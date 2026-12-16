import assert from 'node:assert/strict';

const bucket = () => ({ requests: 0, encodedBodyBytes: 0, gzipResponses: 0 });
const stage = () => ({ encodedBodyBytes: 0, groups: Object.fromEntries(['js','css','webp','other'].map(k => [k, bucket()])) });

/** Only aggregate encoded HTTP response body sizes; no URLs, credentials or WebSocket frames. */
export async function measureRoomTransfers(browser, { room, waitForGm }) {
  const ctx = await browser.newContext({ viewport: { width:1600, height:1000 }, serviceWorkers: 'block' });
  try {
    const page = await ctx.newPage();
    const result = stage();
    const records = [];
    ctx.on('request', req => {
      const url = new URL(req.url());
      if (url.origin !== room.origin || !['http:', 'https:'].includes(url.protocol)) return;
      const type = /\.(js|css|glb|gltf|webp)$/i.exec(url.pathname)?.[1]?.toLowerCase() || 'other';
      records.push({ req, type });
    });
    await page.goto(room.hostUrl);
    await waitForGm(page);
    await page.locator('#map [data-feature-id="gate-north"]').first().waitFor({state:'attached'});
    await page.waitForLoadState('networkidle');
    for (const { req, type } of records.slice()) {
      assert(type !== 'glb' && type !== 'gltf', 'The 2D room must not download model assets');
      const response = await req.response();
      assert(response && response.status() < 400, 'Missing response during cold room transfer check: ' + type);
      await response.finished();
      const { responseBodySize } = await req.sizes();
      assert(Number.isSafeInteger(responseBodySize), 'Chrome did not report an encoded body size');
      // Chromium can subtract provisional headers from a zero-byte cache hit.
      const bytes = Math.max(0, responseBodySize);
      const group = result.groups[type], headers = response.headers();
      group.requests++;
      group.encodedBodyBytes += bytes;
      group.gzipResponses += Number(headers['content-encoding'] === 'gzip' && bytes > 0);
      result.encodedBodyBytes += bytes;
    }
    for (const type of ['js','css','webp']) assert(result.groups[type].encodedBodyBytes > 0, 'Missing ' + type);
    return { unit: 'HTTP encoded response body bytes (no headers or WebSocket frames)', cold2d:result };
  } finally { await ctx.close(); }
}
