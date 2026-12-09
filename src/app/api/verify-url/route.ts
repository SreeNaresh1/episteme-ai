import { NextRequest, NextResponse } from 'next/server';
import { checkLink } from '@/lib/linkChecker';
import { inspectHtmlForPaywalls, resilientHttpFetch } from '@/lib/paywallInspector.mjs';
import { assertPublicHttpUrl } from '@/lib/security/urlGuard.mjs';
import { checkRateLimit } from '@/lib/security/rateLimit';
import { apiErrorResponse } from '@/lib/security/apiErrors';

async function runVerification(req: NextRequest, rawUrl: string, rawTopic?: string) {
  const limited = await checkRateLimit(req, {
    bucket: 'verify-url',
    limit: 30,
    windowMs: 60_000,
  });
  if (limited) return limited;

  const url = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!url || url.length > 2048) {
    return NextResponse.json(
      { error: 'Provide a valid public http:// or https:// URL (max 2048 chars)' },
      { status: 400 }
    );
  }

  const guard = await assertPublicHttpUrl(url);
  if (!guard.safe) {
    return NextResponse.json(
      { error: `Invalid or disallowed URL: ${guard.reason}` },
      { status: 400 }
    );
  }
  const safeUrl = ('url' in guard && guard.url) ? guard.url : url;

  const topic =
    typeof rawTopic === 'string' && rawTopic.trim().length > 0
      ? rawTopic.trim().slice(0, 200)
      : undefined;

  const [linkResult, htmlFetch] = await Promise.all([
    checkLink(safeUrl, topic),
    resilientHttpFetch(safeUrl, 4500),
  ]);

  const domInspection =
    htmlFetch.ok && htmlFetch.html
      ? inspectHtmlForPaywalls(htmlFetch.html, htmlFetch.finalUrl || safeUrl)
      : null;

  return NextResponse.json({
    ...linkResult,
    dom_inspection: domInspection,
    fetch_notes: htmlFetch.ok ? undefined : htmlFetch.error,
  });
}

export async function GET(req: NextRequest) {
  try {
    const url = req.nextUrl.searchParams.get('url') || '';
    const topic = req.nextUrl.searchParams.get('topic') || undefined;
    return await runVerification(req, url, topic);
  } catch (err) {
    return apiErrorResponse(err, 'URL verification failed', 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { url?: string; topic?: string };
    return await runVerification(req, body.url || '', body.topic);
  } catch (err) {
    if (err instanceof SyntaxError) {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }
    return apiErrorResponse(err, 'URL verification failed', 500);
  }
}
