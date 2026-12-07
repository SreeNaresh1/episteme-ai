export function isPrivateOrReservedIp(
  ip: string,
  options?: { allowTestNet?: boolean }
): boolean;

export function isPublicHttpUrlSyntax(raw: string): boolean;

export function assertPublicHttpUrl(
  raw: string,
  options?: { allowTestNet?: boolean }
): Promise<{ safe: true; url: string } | { safe: false; reason: string }>;

export function safeFetch(
  url: string,
  options?: RequestInit & { maxRedirects?: number; allowTestNet?: boolean }
): Promise<Response & { resolvedFinalUrl?: string }>;
