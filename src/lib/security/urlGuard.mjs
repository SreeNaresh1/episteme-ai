/**
 * Shared SSRF-safe URL validation and manual-redirect HTTP fetcher.
 * Used by both TypeScript API routes/libs and ESM CLI scripts.
 */

import dns from 'node:dns/promises';
import net from 'node:net';

const TEST_NET_RANGES = [
  ['192.0.2.0', 24],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
];

function ipv4ToInt(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return (((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
}

function inCidr4(ipInt, baseStr, prefix) {
  const baseInt = ipv4ToInt(baseStr);
  if (baseInt === null) return false;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

/**
 * Check whether an IPv4 or IPv6 address is non-public (private, loopback, link-local, reserved).
 */
export function isPrivateOrReservedIp(ip, { allowTestNet = false } = {}) {
  const clean = ip.replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();

  if (net.isIPv4(clean)) {
    const ipInt = ipv4ToInt(clean);
    if (ipInt === null) return true;

    const blockedRanges = [
      ['0.0.0.0', 8],       // "This" network
      ['10.0.0.0', 8],      // RFC1918 private
      ['100.64.0.0', 10],   // CGNAT
      ['127.0.0.0', 8],     // Loopback
      ['169.254.0.0', 16],  // Link-local / cloud metadata
      ['172.16.0.0', 12],   // RFC1918 private
      ['192.0.0.0', 24],    // IETF protocol assignments
      ['192.168.0.0', 16],  // RFC1918 private
      ['198.18.0.0', 15],   // Benchmarking
      ['224.0.0.0', 4],     // Multicast
      ['240.0.0.0', 4],     // Reserved / broadcast
    ];

    if (!allowTestNet) {
      blockedRanges.push(...TEST_NET_RANGES);
    }

    return blockedRanges.some(([base, prefix]) => inCidr4(ipInt, base, prefix));
  }

  if (net.isIPv6(clean)) {
    // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1
    if (clean.startsWith('::ffff:')) {
      const mapped = clean.slice(7);
      if (net.isIPv4(mapped)) {
        return isPrivateOrReservedIp(mapped, { allowTestNet });
      }
      // Handle hex form like ::ffff:7f00:1
      const hexParts = mapped.split(':');
      if (hexParts.length === 2) {
        const hi = parseInt(hexParts[0], 16);
        const lo = parseInt(hexParts[1], 16);
        if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
          const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
          return isPrivateOrReservedIp(ipv4, { allowTestNet });
        }
      }
      return true;
    }

    if (clean === '::' || clean === '::1') return true;
    // Unique local (fc00::/7 -> fc.. or fd..)
    if (clean.startsWith('fc') || clean.startsWith('fd')) return true;
    // Link-local (fe80::/10 -> fe8., fe9., fea., feb.)
    if (/^fe[89ab]/.test(clean)) return true;
    // Multicast (ff00::/8)
    if (clean.startsWith('ff')) return true;
    // Documentation prefix 2001:db8::/32
    if (clean.startsWith('2001:db8:')) return true;
    return false;
  }

  return true;
}

/**
 * Synchronous URL syntax & obvious internal-hostname check.
 */
export function isPublicHttpUrlSyntax(raw) {
  if (!raw || typeof raw !== 'string') return false;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;

    const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (!host) return false;
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      return false;
    }

    if (net.isIP(host)) {
      return !isPrivateOrReservedIp(host);
    }

    return true;
  } catch {
    return false;
  }
}

/**
 * Full async SSRF guard: validates syntax AND resolves DNS records to ensure
 * the target host does not resolve to private, loopback, or metadata IPs.
 */
export async function assertPublicHttpUrl(raw, { allowTestNet = false } = {}) {
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return { safe: false, reason: 'Invalid URL syntax' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { safe: false, reason: 'Only http:// and https:// URLs are allowed' };
  }
  if (parsed.username || parsed.password) {
    return { safe: false, reason: 'Credentials in URL are not allowed' };
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return { safe: false, reason: 'Local or internal hostnames are blocked' };
  }

  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host, { allowTestNet })) {
      return { safe: false, reason: `Non-public IP address blocked (${host})` };
    }
    return { safe: true, url: parsed.toString() };
  }

  // Simulated/invalid TLD (e.g. .invalid used in TC3) -> allow lookup to fail cleanly downstream as broken
  if (host.endsWith('.invalid')) {
    return { safe: true, url: parsed.toString() };
  }

  try {
    const addresses = await dns.lookup(host, { all: true, verbatim: true });
    if (!addresses || addresses.length === 0) {
      return { safe: true, url: parsed.toString() };
    }
    for (const addr of addresses) {
      if (isPrivateOrReservedIp(addr.address, { allowTestNet })) {
        return {
          safe: false,
          reason: `DNS resolved to non-public IP (${addr.address})`,
        };
      }
    }
  } catch {
    // DNS failures (NXDOMAIN) are not SSRF; let fetch report them as broken links
  }

  return { safe: true, url: parsed.toString() };
}

/**
 * Performs fetch with manual redirect handling so every redirect Location
 * is re-validated against SSRF rules before following.
 */
export async function safeFetch(url, options = {}) {
  const {
    maxRedirects = 5,
    allowTestNet = false,
    ...fetchOptions
  } = options;

  let currentUrl = url;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const guard = await assertPublicHttpUrl(currentUrl, { allowTestNet });
    if (!guard.safe) {
      throw new Error(`SSRF_BLOCKED: ${guard.reason}`);
    }

    const response = await fetch(currentUrl, {
      ...fetchOptions,
      redirect: 'manual',
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        return response;
      }
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    // Attach resolved finalUrl since redirect:'manual' leaves response.url equal to request url
    Object.defineProperty(response, 'resolvedFinalUrl', {
      value: currentUrl,
      enumerable: false,
    });
    return response;
  }

  throw new Error('Too many redirects');
}
