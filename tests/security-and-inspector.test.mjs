import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isPrivateOrReservedIp,
  isPublicHttpUrlSyntax,
  assertPublicHttpUrl,
  safeFetch,
} from '../src/lib/security/urlGuard.mjs';
import { inspectHtmlForPaywalls } from '../src/lib/paywallInspector.mjs';

test('isPrivateOrReservedIp blocks loopback, RFC1918, metadata, and IPv6 private ranges', () => {
  assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('10.0.0.5'), true);
  assert.equal(isPrivateOrReservedIp('172.16.5.1'), true);
  assert.equal(isPrivateOrReservedIp('192.168.1.1'), true);
  assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
  assert.equal(isPrivateOrReservedIp('::1'), true);
  assert.equal(isPrivateOrReservedIp('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('fc00::1'), true);
  assert.equal(isPrivateOrReservedIp('fe80::1'), true);
  assert.equal(isPrivateOrReservedIp('192.0.2.1'), true);
  assert.equal(isPrivateOrReservedIp('192.0.2.1', { allowTestNet: true }), false);
  assert.equal(isPrivateOrReservedIp('8.8.8.8'), false);
  assert.equal(isPrivateOrReservedIp('1.1.1.1'), false);
});

test('isPublicHttpUrlSyntax rejects unsafe protocols, credentials, and internal hosts', () => {
  assert.equal(isPublicHttpUrlSyntax('http://localhost:3000'), false);
  assert.equal(isPublicHttpUrlSyntax('http://127.0.0.1:8080'), false);
  assert.equal(isPublicHttpUrlSyntax('http://169.254.169.254/latest/meta-data/'), false);
  assert.equal(isPublicHttpUrlSyntax('ftp://example.com/file'), false);
  assert.equal(isPublicHttpUrlSyntax('https://user:pass@example.com'), false);
  assert.equal(isPublicHttpUrlSyntax('https://service.internal/api'), false);
  assert.equal(isPublicHttpUrlSyntax('https://docs.python.org/3/tutorial/'), true);
});

test('assertPublicHttpUrl rejects private IPs and allows .invalid simulation domains', async () => {
  const blocked = await assertPublicHttpUrl('http://169.254.169.254/latest/meta-data/');
  assert.equal(blocked.safe, false);

  const allowedInvalid = await assertPublicHttpUrl('https://this-course-does-not-exist-learnpath-tc3.invalid/algorithms');
  assert.equal(allowedInvalid.safe, true);
});

test('safeFetch blocks initial local targets before making network requests', async () => {
  await assert.rejects(
    () => safeFetch('http://127.0.0.1:1/secret'),
    /SSRF_BLOCKED/
  );
});

test('safeFetch blocks 302 redirects pointing to internal metadata IP', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(null, {
      status: 302,
      headers: { Location: 'http://169.254.169.254/latest/meta-data/' },
    });

  try {
    await assert.rejects(
      () => safeFetch('https://1.1.1.1/course'),
      /SSRF_BLOCKED/
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('inspectHtmlForPaywalls detects paid patterns vs Schema.org free indicators', () => {
  const paidHtml = `
    <html><head><title>Paid Course</title></head>
    <body><p>Start your 7-day free trial, billed monthly at $49/month. Subscribe to unlock.</p></body></html>
  `;
  const paid = inspectHtmlForPaywalls(paidHtml, 'https://example.com/paid');
  assert.equal(paid.is_free, false);
  assert.ok(paid.detected_paywall_markers.length > 0);

  const freeHtml = `
    <html><head><title>Open Course</title>
    <script type="application/ld+json">{"@type":"Course","isAccessibleForFree":true,"offers":{"price":0}}</script></head>
    <body><p>100% free open courseware, audit this course for free, no credit card required.</p></body></html>
  `;
  const free = inspectHtmlForPaywalls(freeHtml, 'https://example.com/free');
  assert.equal(free.is_free, true);
  assert.equal(free.is_accessible_for_free_schema, true);
});
