/**
 * Link Checker — verifies that course URLs are both reachable and free.
 *
 * States:
 *   live_free — URL responds successfully AND matches a known-free-platform pattern.
 *   live_unknown — URL responds successfully but we cannot confirm free pricing.
 *   paid — URL matches a known-paid-platform heuristic (checked before HTTP fetch).
 *   broken — URL is unreachable (network error, timeout, 4xx/5xx response).
 *   unknown — HTTP fetch succeeded but status/evidence is inconclusive.
 *
 * Every result carries: checked_at timestamp, http_status, classification_reason,
 * and (when applicable) a verified replacement resource.
 */

import { discoverFreeWebAlternative } from './webDiscovery';
import { safeFetch } from './security/urlGuard.mjs';
import { getDb } from './db';
import { REPLACEMENT_POOL } from './curatedResources.mjs';

export { REPLACEMENT_POOL };

export type LinkStatus = 'live_free' | 'live_unknown' | 'paid' | 'broken' | 'unknown';

export interface LinkCheckResult {
  url: string;
  status: LinkStatus;
  http_status: number | null;
  checked_at: string;
  is_free: boolean;
  classification_reason: string;
  replacement?: ReplacementResource;
}

export interface ReplacementResource {
  title: string;
  url: string;
  platform: string;
  topic_tag: string;
  reason: string;
  verification?: LinkCheckResult;
  discovery_method?: 'open_web_crawler' | 'open_syllabus_index' | 'curated_repository';
  free_confidence_score?: number;
  dom_evidence?: Record<string, unknown>;
  search_query_used?: string;
}

// ─── Known paid-platform URL patterns ──────────────────────────────────────
// These platforms require purchase/subscription for course content.
const PAID_PLATFORM_PATTERNS: string[] = [
  'udemy.com',
  'pluralsight.com',
  'linkedin.com/learning',
  'skillshare.com',
  'masterclass.com',
  'brilliant.org',
];

// ─── Known free-platform URL patterns ──────────────────────────────────────
// Content at these paths is confirmed freely accessible (audit-able).
const FREE_PLATFORM_PATTERNS: string[] = [
  'freecodecamp.org',
  'khanacademy.org',
  'theodinproject.com',
  'developer.mozilla.org',
  'react.dev',
  'docs.python.org',
  'pandas.pydata.org',
  'matplotlib.org',
  'seaborn.pydata.org',
  'learn.microsoft.com',        // Microsoft Learn is free
  'developers.google.com',      // Google Developers is free
  'mode.com',
  'fast.ai',
  'public.tableau.com',
  'coursera.org',
  'kaggle.com',
  'numpy.org',
  'github.com',
  'web.dev',
  'javascript.info',
  'css-tricks.com',
  'fullstackopen.com',
  'cs50.harvard.edu',
  'missing.csail.mit.edu',
  'linuxjourney.com',
  'portswigger.net',
  'owasp.org',
  'postgresql.org',
  'git-scm.com',
  'docs.docker.com',
  'docker.com',
  'kubernetes.io',
  'doc.rust-lang.org',
  'rust-lang.org',
  'go.dev',
  'overthewire.org',
  'flutter.dev',
  'docs.flutter.dev',
  'developer.android.com',
  'huggingface.co',
  'scikit-learn.org',
  'pytorch.org',
  'ocw.mit.edu',
  'w3schools.com',
  'lawsofux.com',
  'fastapi.tiangolo.com',
];

// ─── Curated free resource catalog imported from ./curatedResources.mjs ─────

// ─── Helper predicates ──────────────────────────────────────────────────────
function isKnownPaidPlatform(url: string): boolean {
  const lower = url.toLowerCase();
  return PAID_PLATFORM_PATTERNS.some((p) => lower.includes(p));
}

function isKnownFreePlatform(url: string): boolean {
  const lower = url.toLowerCase();
  return FREE_PLATFORM_PATTERNS.some((p) => lower.includes(p));
}

// ─── Topic-aware replacement selection ─────────────────────────────────────
function pickReplacement(
  badUrl: string,
  topicHint?: string
): Omit<ReplacementResource, 'reason' | 'verification'> {
  const hint = (topicHint || '').toLowerCase();
  const badUrlLower = (badUrl || '').toLowerCase();

  // Extract relevant tokens from topicHint and badUrl slug
  const hintTokens = hint
    .split(/[\s,/:_\-]+/)
    .map(t => t.trim())
    .filter(t => t.length >= 3 && !['week', 'module', 'part', 'course', 'simulated', 'paid', 'broken', 'link'].includes(t));

  const urlTokens = badUrlLower
    .split(/[\s,/:_\-\.]+/)
    .filter(t => t.length >= 3 && !['https', 'http', 'www', 'com', 'org', 'course', 'courses', 'html'].includes(t));

  const allTokens = Array.from(new Set([...hintTokens, ...urlTokens]));

  // Score candidate resources by token overlap and tag matching
  const scored = REPLACEMENT_POOL.filter((r) => r.url !== badUrl).map((r) => {
    let score = 0;
    const titleLower = r.title.toLowerCase();

    for (const tag of r.topic_tags) {
      if (allTokens.some(tok => tok === tag || tok.includes(tag) || tag.includes(tok))) {
        score += 3;
      }
    }

    for (const tok of allTokens) {
      if (titleLower.includes(tok)) {
        score += 2;
      }
    }

    return { ...r, score };
  });

  // Sort descending by score, preserving stable order for ties
  scored.sort((a, b) => b.score - a.score);

  // Pick top scoring candidate. If no score match, fallback safely to REPLACEMENT_POOL[0]
  const picked = (scored[0] && scored[0].score > 0) ? scored[0] : REPLACEMENT_POOL[0];

  return {
    title: picked.title,
    url: picked.url,
    platform: picked.platform,
    topic_tag: picked.topic_tags[0] ?? 'general',
  };
}

async function readUrlCache(url: string): Promise<{
  status: LinkStatus;
  http_status: number | null;
  is_free: boolean;
  classification_reason: string;
  checked_at: string;
} | null> {
  try {
    const db = await getDb();
    const row = await db.get<{
      status: LinkStatus;
      http_status: number | null;
      is_free: number;
      classification_reason: string | null;
      checked_at: string;
    }>(
      `SELECT status, http_status, is_free, classification_reason, checked_at
       FROM url_cache
       WHERE url = ? AND expires_at > datetime('now')`,
      url
    );

    if (!row) return null;
    return {
      status: row.status,
      http_status: row.http_status,
      is_free: Boolean(row.is_free),
      classification_reason: row.classification_reason || 'Cached verification result',
      checked_at: row.checked_at,
    };
  } catch {
    return null;
  }
}

async function writeUrlCache(result: LinkCheckResult): Promise<void> {
  try {
    const db = await getDb();
    const ttlHours = result.status === 'live_free' || result.status === 'paid' ? 24 : 1;
    const expiresAt = new Date(Date.now() + ttlHours * 60 * 60 * 1000).toISOString();
    await db.run(
      `INSERT INTO url_cache (url, status, http_status, is_free, classification_reason, checked_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(url) DO UPDATE SET
         status = excluded.status,
         http_status = excluded.http_status,
         is_free = excluded.is_free,
         classification_reason = excluded.classification_reason,
         checked_at = excluded.checked_at,
         expires_at = excluded.expires_at`,
      result.url,
      result.status,
      result.http_status,
      result.is_free ? 1 : 0,
      result.classification_reason,
      result.checked_at,
      expiresAt
    );
  } catch {
    // Non-fatal if cache write fails
  }
}

// ─── Core link check ────────────────────────────────────────────────────────
export async function checkLink(
  url: string,
  topicHint?: string,
  options?: { bypassCache?: boolean }
): Promise<LinkCheckResult> {
  const checked_at = new Date().toISOString();

  // Helper to obtain a dynamic open-web verified replacement
  const getDiscoveredReplacement = async (reasonPrefix: string): Promise<ReplacementResource> => {
    try {
      const discovered = await discoverFreeWebAlternative(url, topicHint);
      return {
        title: discovered.title,
        url: discovered.url,
        platform: discovered.platform,
        topic_tag: discovered.topic_tag,
        reason: `${reasonPrefix} Discovered replacement via ${discovered.discovery_method}: ${discovered.title} (${discovered.platform}) with ${Math.round(discovered.free_confidence_score * 100)}% free confidence.`,
        discovery_method: discovered.discovery_method,
        free_confidence_score: discovered.free_confidence_score,
        dom_evidence: discovered.dom_evidence,
        search_query_used: discovered.search_query_used,
      };
    } catch {
      const rep = pickReplacement(url, topicHint);
      return {
        ...rep,
        reason: `${reasonPrefix} Replaced with verified free alternative: ${rep.title}.`,
        discovery_method: 'curated_repository',
        free_confidence_score: 1.0,
      };
    }
  };

  if (!options?.bypassCache) {
    const cached = await readUrlCache(url);
    if (cached) {
      if (cached.status === 'paid' || cached.status === 'broken') {
        const replacement = await getDiscoveredReplacement(cached.classification_reason);
        return {
          url,
          status: cached.status,
          http_status: cached.http_status,
          checked_at: cached.checked_at,
          is_free: false,
          classification_reason: cached.classification_reason,
          replacement,
        };
      }
      return {
        url,
        status: cached.status,
        http_status: cached.http_status,
        checked_at: cached.checked_at,
        is_free: cached.is_free,
        classification_reason: cached.classification_reason,
      };
    }
  }

  // Step 1: Perform SSRF-safe live HTTP reachability check with modern headers
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);

    const response = await safeFetch(url, {
      method: 'HEAD',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        'Sec-Ch-Ua': '"Chromium";v="124", "Google Chrome";v="124", "Not-A.Brand";v="99"',
        'Sec-Ch-Ua-Mobile': '?0',
        'Sec-Ch-Ua-Platform': '"Windows"',
      },
      maxRedirects: 5,
    });
    clearTimeout(timer);

    const http_status = response.status;
    const resolvedFinalUrl =
      'resolvedFinalUrl' in response && typeof response.resolvedFinalUrl === 'string'
        ? response.resolvedFinalUrl
        : undefined;
    const finalUrl = resolvedFinalUrl || response.url || url;

    // 1. Explicit 404 or 5xx: Unreachable/broken regardless of domain
    if (http_status === 404 || http_status >= 500) {
      const replacement = await getDiscoveredReplacement(`Original resource returned HTTP ${http_status}.`);
      const res: LinkCheckResult = {
        url,
        status: 'broken',
        http_status,
        checked_at,
        is_free: false,
        classification_reason: `HTTP ${http_status} response. Resource is unavailable or does not exist.`,
        replacement,
      };
      await writeUrlCache(res);
      return res;
    }

    // 2. Paid platform heuristic (reachability verified: responded 2xx/3xx or 401/403 paywall)
    if (isKnownPaidPlatform(url) || isKnownPaidPlatform(finalUrl)) {
      const replacement = await getDiscoveredReplacement(`Original resource at ${url} requires paid subscription.`);
      const res: LinkCheckResult = {
        url,
        status: 'paid',
        http_status,
        checked_at,
        is_free: false,
        classification_reason:
          'URL matches a known paid-subscription platform. Content requires purchase or subscription.',
        replacement,
      };
      await writeUrlCache(res);
      return res;
    }

    // 3. Other 4xx responses on non-paid domains
    if (http_status >= 400) {
      const replacement = await getDiscoveredReplacement(`Original resource returned HTTP ${http_status}.`);
      const res: LinkCheckResult = {
        url,
        status: 'broken',
        http_status,
        checked_at,
        is_free: false,
        classification_reason: `HTTP ${http_status} response. Resource is unavailable or access-restricted.`,
        replacement,
      };
      await writeUrlCache(res);
      return res;
    }

    // 4. 2xx/3xx: Accessible — check against verified free platform allow-list
    if (isKnownFreePlatform(url) || isKnownFreePlatform(finalUrl)) {
      const res: LinkCheckResult = {
        url,
        status: 'live_free',
        http_status,
        checked_at,
        is_free: true,
        classification_reason:
          `URL is reachable (HTTP ${http_status}) and matches a verified free platform.`,
      };
      await writeUrlCache(res);
      return res;
    }

    // 5. Accessible 2xx/3xx but not on verified-free allow-list
    const res: LinkCheckResult = {
      url,
      status: 'live_unknown',
      http_status,
      checked_at,
      is_free: false,
      classification_reason:
        `URL is reachable (HTTP ${http_status}) but the platform is not on the verified-free list. Manual review recommended.`,
    };
    await writeUrlCache(res);
    return res;
  } catch (err) {
    // Network error, DNS failure (NXDOMAIN), SSRF block, or timeout
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    const isSsrfBlocked = err instanceof Error && err.message.startsWith('SSRF_BLOCKED:');
    const replacement = await getDiscoveredReplacement(
      isSsrfBlocked
        ? 'Original resource blocked by network safety policy.'
        : isTimeout
          ? 'Original resource timed out.'
          : 'Original resource unreachable due to network/DNS error.'
    );
    const res: LinkCheckResult = {
      url,
      status: 'broken',
      http_status: null,
      checked_at,
      is_free: false,
      classification_reason: isSsrfBlocked
        ? err.message
        : isTimeout
          ? 'Request timed out after 4 s. Resource may be down or blocking automated requests.'
          : `Network error: ${err instanceof Error ? err.message : String(err)}`,
      replacement,
    };
    if (!isSsrfBlocked) {
      await writeUrlCache(res);
    }
    return res;
  }
}

// ─── Verify a replacement and return it with its own check result ───────────
export async function verifyReplacement(
  rep: Omit<ReplacementResource, 'verification'>,
  topicHint?: string
): Promise<ReplacementResource> {
  const check = await checkLink(rep.url, topicHint);
  return { ...rep, verification: check };
}

// ─── Batch check with URL deduplication & high concurrency ───────────────────
export async function checkAllLinks(
  resources: { id: string; url: string; topic_hint?: string }[]
): Promise<Map<string, LinkCheckResult>> {
  const results = new Map<string, LinkCheckResult>();
  if (resources.length === 0) return results;

  // Deduplicate by URL to avoid duplicate network fetches across 52 weeks
  const uniqueUrls = new Map<string, string | undefined>();
  for (const r of resources) {
    if (!uniqueUrls.has(r.url)) {
      uniqueUrls.set(r.url, r.topic_hint);
    }
  }

  // Check unique URLs with concurrency of 6
  const urlEntries = Array.from(uniqueUrls.entries());
  const urlResults = new Map<string, LinkCheckResult>();
  const CONCURRENCY = 6;

  for (let i = 0; i < urlEntries.length; i += CONCURRENCY) {
    const chunk = urlEntries.slice(i, i + CONCURRENCY);
    const chunkResults = await Promise.all(
      chunk.map(([url, hint]) => checkLink(url, hint))
    );
    chunk.forEach(([url], idx) => {
      urlResults.set(url, chunkResults[idx]);
    });
  }

  // Map back to each individual resource ID
  for (const r of resources) {
    const res = urlResults.get(r.url);
    if (res) {
      results.set(r.id, res);
    }
  }

  return results;
}
