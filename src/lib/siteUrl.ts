const DEFAULT_PRODUCTION_URL = 'https://episteme-ai-one.vercel.app';

function normalizeUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  return `https://${trimmed}`;
}

/**
 * Resolve the canonical base URL for metadata, sitemaps, and structured data.
 */
export function getSiteUrl(): string {
  const candidates = [
    process.env.NEXT_PUBLIC_SITE_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
    process.env.VERCEL_URL,
  ];

  for (const candidate of candidates) {
    if (!candidate) continue;
    const normalized = normalizeUrl(candidate);
    try {
      new URL(normalized);
      return normalized;
    } catch {
      // Ignore malformed env values and fall through to next candidate.
    }
  }

  return process.env.NODE_ENV === 'production'
    ? DEFAULT_PRODUCTION_URL
    : 'http://localhost:3000';
}
