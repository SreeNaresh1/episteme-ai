/**
 * Scheduled catalog link-health verifier.
 * Audits every URL in REPLACEMENT_POOL for reachability and paywall regressions.
 *
 * Usage:
 *   npm run verify:catalog
 *   node scripts/verify-catalog.mjs --json
 *   node scripts/verify-catalog.mjs --strict
 */

import { REPLACEMENT_POOL } from '../src/lib/curatedResources.mjs';
import { inspectHtmlForPaywalls, resilientHttpFetch } from '../src/lib/paywallInspector.mjs';

const args = process.argv.slice(2);
const jsonMode = args.includes('--json');
const strictMode = args.includes('--strict');

async function auditEntry(entry) {
  const res = await resilientHttpFetch(entry.url, 6000);
  if (!res.ok) {
    const isAntiBot = res.status === 403 || res.status === 429;
    return {
      title: entry.title,
      url: entry.url,
      platform: entry.platform,
      status: isAntiBot ? 'anti_bot_challenge' : 'broken',
      http_status: res.status,
      error: res.error,
    };
  }

  const dom = inspectHtmlForPaywalls(res.html, res.finalUrl || entry.url);
  const status = dom.is_free
    ? 'live_free'
    : dom.detected_paywall_markers.length > 0
      ? 'paywall_flagged'
      : 'unverified';

  return {
    title: entry.title,
    url: entry.url,
    platform: entry.platform,
    status,
    http_status: res.status,
    confidence: dom.confidence_score,
    paywall_markers: dom.detected_paywall_markers,
  };
}

async function main() {
  const results = [];
  const CONCURRENCY = 4;

  for (let i = 0; i < REPLACEMENT_POOL.length; i += CONCURRENCY) {
    const chunk = REPLACEMENT_POOL.slice(i, i + CONCURRENCY);
    const chunkResults = await Promise.all(chunk.map(auditEntry));
    results.push(...chunkResults);
  }

  const liveFree = results.filter((r) => r.status === 'live_free').length;
  const antiBot = results.filter((r) => r.status === 'anti_bot_challenge').length;
  const unverified = results.filter((r) => r.status === 'unverified');
  const broken = results.filter((r) => r.status === 'broken');
  const paywalled = results.filter((r) => r.status === 'paywall_flagged');

  if (jsonMode) {
    console.log(
      JSON.stringify(
        {
          total: results.length,
          live_free: liveFree,
          anti_bot_challenge: antiBot,
          unverified_count: unverified.length,
          broken_count: broken.length,
          paywall_flagged_count: paywalled.length,
          results,
        },
        null,
        2
      )
    );
  } else {
    console.log(`Catalog Audit: ${results.length} URLs checked`);
    console.log(`  live_free:          ${liveFree}`);
    console.log(`  anti_bot_challenge: ${antiBot}`);
    console.log(`  unverified:         ${unverified.length}`);
    console.log(`  broken:             ${broken.length}`);
    console.log(`  paywall_flagged:    ${paywalled.length}`);
    for (const item of [...broken, ...paywalled, ...unverified]) {
      console.warn(`  [FLAGGED] ${item.status}: ${item.title} (${item.url}) -> ${item.error || item.paywall_markers?.join(', ') || 'low confidence'}`);
    }
  }

  if (strictMode && (broken.length > 0 || paywalled.length > 0)) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
