import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { checkAllLinks, verifyReplacement } from '@/lib/linkChecker';
import { generateId } from '@/lib/security/ids';
import { checkRateLimit } from '@/lib/security/rateLimit';
import { getExistingSessionId } from '@/lib/security/session';
import { canAccessRun } from '@/lib/security/adminAuth';
import { apiErrorResponse } from '@/lib/security/apiErrors';

export const maxDuration = 60;

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const limited = await checkRateLimit(req, {
      bucket: 'runs-verify',
      limit: 15,
      windowMs: 60_000,
    });
    if (limited) return limited;

    const { id } = await params;
    const db = await getDb();

    const run = await db.get<{
      id: string;
      owner_id: string | null;
      goal: string;
      status: string;
    }>('SELECT id, owner_id, goal, status FROM runs WHERE id = ?', id);
    if (!run) {
      return NextResponse.json({ error: 'Run not found' }, { status: 404 });
    }

    if (!canAccessRun(req, run.owner_id, getExistingSessionId(req))) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const resources = await db.all<{
      id: string;
      url: string;
      title: string;
      week_id: string;
      week_title: string;
    }>(
      `SELECT r.id, r.url, r.title, r.week_id, w.title as week_title
       FROM resources r
       JOIN weeks w ON r.week_id = w.id
       WHERE r.run_id = ? AND (r.link_status = 'unchecked' OR r.link_status IS NULL OR r.link_status = '')`,
      id
    );

    if (resources.length === 0) {
      return NextResponse.json({
        message: 'All resources already checked. No pending verifications.',
        summary: {
          total: 0,
          live_free: 0,
          live_unknown: 0,
          paid: 0,
          broken: 0,
          unknown: 0,
          replacements_inserted: 0,
        },
      });
    }

    const resourcesWithHints = resources.map((r) => ({
      id: r.id,
      url: r.url,
      topic_hint: r.week_title,
    }));
    const results = await checkAllLinks(resourcesWithHints);

    const summary = {
      total: resources.length,
      live_free: 0,
      live_unknown: 0,
      paid: 0,
      broken: 0,
      unknown: 0,
      replacements_inserted: 0,
    };

    const itemsNeedingReplacement = resources.filter((res) => {
      const r = results.get(res.id);
      return r && r.replacement && (r.status === 'paid' || r.status === 'broken');
    });

    const verifiedReplacements = new Map<string, Awaited<ReturnType<typeof verifyReplacement>>>();
    if (itemsNeedingReplacement.length > 0) {
      await Promise.all(
        itemsNeedingReplacement.map(async (res) => {
          const r = results.get(res.id)!;
          if (r.replacement) {
            const verified = await verifyReplacement(r.replacement, res.week_title);
            verifiedReplacements.set(res.id, verified);
          }
        })
      );
    }

    let needsReview = false;

    await db.transaction(async (tx) => {
      for (const res of resources) {
        const result = results.get(res.id);
        if (!result) continue;

        switch (result.status) {
          case 'live_free':
            summary.live_free++;
            break;
          case 'live_unknown':
            summary.live_unknown++;
            break;
          case 'paid':
            summary.paid++;
            break;
          case 'broken':
            summary.broken++;
            break;
          default:
            summary.unknown++;
        }

        await tx.run(
          `UPDATE resources
           SET link_status = ?,
               link_checked_at = ?,
               link_http_status = ?,
               is_free = ?,
               classification_reason = ?
           WHERE id = ?`,
          result.status,
          result.checked_at,
          result.http_status ?? null,
          result.is_free ? 1 : 0,
          result.classification_reason,
          res.id
        );

        const verified = verifiedReplacements.get(res.id);
        if (verified) {
          if (
            verified.verification &&
            (verified.verification.status === 'live_free' ||
              verified.verification.status === 'live_unknown')
          ) {
            const replId = generateId();
            await tx.run(
              `INSERT INTO resources
                (id, week_id, run_id, title, url, platform, is_free, link_status,
                 link_checked_at, link_http_status, classification_reason, replaced_by, replacement_reason,
                 discovery_method, free_confidence, dom_evidence)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              replId,
              res.week_id,
              id,
              verified.title,
              verified.url,
              verified.platform,
              verified.verification.is_free ? 1 : 0,
              verified.verification.status,
              verified.verification.checked_at,
              verified.verification.http_status ?? null,
              verified.verification.classification_reason,
              null,
              null,
              verified.discovery_method || 'open_web_crawler',
              verified.free_confidence_score ?? 1.0,
              JSON.stringify(verified.dom_evidence || {})
            );
            await tx.run(
              'UPDATE resources SET replaced_by = ?, replacement_reason = ? WHERE id = ?',
              verified.url,
              verified.reason,
              res.id
            );
            summary.replacements_inserted++;
          } else {
            const failReason = verified.verification
              ? `Replacement at ${verified.url} also unavailable (${verified.verification.status}). Manual review required.`
              : 'Replacement could not be verified. Manual review required.';
            await tx.run(
              'UPDATE resources SET replaced_by = ?, replacement_reason = ? WHERE id = ?',
              null,
              failReason,
              res.id
            );
          }
        }
      }

      needsReview = summary.paid + summary.broken + summary.live_unknown > 0;
      await tx.run(
        "UPDATE runs SET status = ?, updated_at = datetime('now') WHERE id = ?",
        needsReview ? 'needs_review' : 'verified',
        id
      );
    });

    return NextResponse.json({
      summary,
      run_status: needsReview ? 'needs_review' : 'verified',
      checked_at: new Date().toISOString(),
    });
  } catch (err) {
    return apiErrorResponse(err, 'Link verification failed', 500);
  }
}
