import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { generateId } from '@/lib/security/ids';
import { getExistingSessionId } from '@/lib/security/session';
import { canAccessRun, isDemoToolsAllowed } from '@/lib/security/adminAuth';
import { apiErrorResponse } from '@/lib/security/apiErrors';

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (!isDemoToolsAllowed(req)) {
      return NextResponse.json(
        { error: 'Demo injection is disabled in production.' },
        { status: 403 }
      );
    }

    const { id } = await params;
    let type: 'udemy' | 'broken' = 'udemy';
    try {
      const body = (await req.json()) as { type?: 'udemy' | 'broken' };
      if (body?.type === 'broken') type = 'broken';
    } catch {
      type = 'udemy';
    }

    const db = await getDb();
    const run = await db.get<{ id: string; owner_id: string | null; goal: string }>(
      'SELECT id, owner_id, goal FROM runs WHERE id = ?',
      id
    );
    if (!run) {
      return NextResponse.json({ error: 'Run not found' }, { status: 404 });
    }

    if (!canAccessRun(req, run.owner_id, getExistingSessionId(req))) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const firstWeek = await db.get<{ id: string; week_number: number }>(
      'SELECT id, week_number FROM weeks WHERE run_id = ? ORDER BY week_number ASC LIMIT 1',
      id
    );
    if (!firstWeek) {
      return NextResponse.json({ error: 'No weeks found for this run' }, { status: 400 });
    }

    const rid = generateId();

    if (type === 'udemy') {
      const goalLower = (run.goal || '').toLowerCase();
      let title = 'Complete Python Bootcamp: Go from zero to hero [Udemy - Paid Course]';
      let url = 'https://www.udemy.com/course/python-bootcamp/';

      if (goalLower.includes('web') || goalLower.includes('fullstack') || goalLower.includes('frontend') || goalLower.includes('javascript') || goalLower.includes('react')) {
        title = 'The Complete 2026 Web Development Bootcamp [Udemy - Paid Course]';
        url = 'https://www.udemy.com/course/the-complete-web-development-bootcamp/';
      } else if (goalLower.includes('machine learning') || goalLower.includes('ai') || goalLower.includes('deep learning')) {
        title = 'Machine Learning A-Z: AI, Python & R [Udemy - Paid Course]';
        url = 'https://www.udemy.com/course/machinelearning/';
      } else if (goalLower.includes('cyber') || goalLower.includes('security') || goalLower.includes('hack')) {
        title = 'The Complete Cyber Security Course: Hackers Exposed! [Udemy - Paid Course]';
        url = 'https://www.udemy.com/course/the-complete-internet-security-course/';
      } else if (goalLower.includes('cloud') || goalLower.includes('devops') || goalLower.includes('docker') || goalLower.includes('kubernetes')) {
        title = 'Docker & Kubernetes: The Practical Guide [Udemy - Paid Course]';
        url = 'https://www.udemy.com/course/docker-kubernetes-the-practical-guide/';
      } else if (goalLower.includes('mobile') || goalLower.includes('flutter') || goalLower.includes('android') || goalLower.includes('ios')) {
        title = 'Flutter & Dart - The Complete Guide [Udemy - Paid Course]';
        url = 'https://www.udemy.com/course/learn-flutter-dart-to-build-ios-android-apps/';
      } else if (goalLower.includes('design') || goalLower.includes('ui') || goalLower.includes('ux') || goalLower.includes('figma')) {
        title = 'User Experience Design Essentials - Adobe XD / Figma [Udemy - Paid Course]';
        url = 'https://www.udemy.com/course/ui-ux-web-design-using-adobe-xd/';
      }

      await db.transaction(async (tx) => {
        await tx.run(
          `INSERT INTO resources (id, week_id, run_id, title, url, platform, is_free, link_status)
           VALUES (?, ?, ?, ?, ?, 'Udemy', 0, 'unchecked')`,
          rid,
          firstWeek.id,
          id,
          title,
          url
        );
        await tx.run("UPDATE runs SET status = 'needs_review', updated_at = datetime('now') WHERE id = ?", id);
      });

      return NextResponse.json({
        success: true,
        message: 'Injected real Udemy course URL into Week 1. Click "Verify Links & Self-Heal" to watch Episteme detect the paywall and autonomously hot-swap it.',
        resource_id: rid,
        week_id: firstWeek.id,
        type: 'udemy',
      });
    } else {
      const title = 'Advanced Data Structures & Algorithms [Dead Link / 404 Simulation]';
      const url = 'https://this-course-does-not-exist-learnpath-tc3.invalid/algorithms';
      await db.transaction(async (tx) => {
        await tx.run(
          `INSERT INTO resources (id, week_id, run_id, title, url, platform, is_free, link_status)
           VALUES (?, ?, ?, ?, ?, 'Unknown', 1, 'unchecked')`,
          rid,
          firstWeek.id,
          id,
          title,
          url
        );
        await tx.run("UPDATE runs SET status = 'needs_review', updated_at = datetime('now') WHERE id = ?", id);
      });

      return NextResponse.json({
        success: true,
        message: 'Injected dead URL into Week 1. Click "Verify Links & Self-Heal" to watch Episteme crawl, flag the broken link, and hot-swap a verified replacement.',
        resource_id: rid,
        week_id: firstWeek.id,
        type: 'broken',
      });
    }
  } catch (err) {
    return apiErrorResponse(err, 'Failed to inject demo resource', 500);
  }
}
