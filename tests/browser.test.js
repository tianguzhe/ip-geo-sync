import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

test('发布包在 Chromium 中启动、刷新、加载地图并同步网页', { timeout: 60000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ip-geo-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { version } = JSON.parse(readFileSync('manifest.json', 'utf8'));
  execFileSync('unzip', ['-q', `dist/IP-Geo-Sync-${version}.zip`, '-d', dir]);
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true, timezoneId: 'UTC',
    args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`,
      '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND']
  });
  t.after(() => context.close());
  context.setDefaultTimeout(8000);
  const errors = [];
  context.on('weberror', error => errors.push(error.error().message));
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const origin = new URL(worker.url()).host;
  const popup = await context.newPage();
  const tiles = [];
  await context.route('https://server.arcgisonline.com/**', route => {
    tiles.push(route.request().url());
    return route.fulfill({ contentType: 'image/png', path: 'icons/icon16.png' });
  });
  await context.route('https://example.org/**', route =>
    route.fulfill({ contentType: 'text/html', body: '<title>Test</title>' }));

  // 阻止启动时真实联网，等安装检查结束后用固定响应覆盖外部服务。
  await popup.goto(`chrome-extension://${origin}/popup.html`);
  await popup.waitForFunction(async () => {
    const { geoFailures } = await chrome.storage.session.get('geoFailures');
    return geoFailures && Object.keys(geoFailures).length === 3;
  });
  await popup.evaluate(() => chrome.runtime.sendMessage({ action: 'checkUpdate' }));
  await worker.evaluate(async () => {
    await chrome.storage.session.clear();
    globalThis.testIp = '2001:db8::1';
    globalThis.fetch = async url => {
      const ip = globalThis.testIp;
      if (url.includes('cloudflare')) return new Response('ip=' + ip);
      if (url.includes('ipwho.is')) return Response.json({
        ip, country: 'Japan', country_code: 'JP', latitude: ip.endsWith('1') ? 35 : 36,
        longitude: 139, timezone: 'Asia/Tokyo'
      });
      throw new Error('Unexpected URL ' + url);
    };
  });
  await popup.click('#refresh-btn');
  await popup.waitForFunction(() => document.querySelector('#refresh-btn').matches('.success,.error'));
  assert.equal(await popup.textContent('#ip'), '2001:db8::1', JSON.stringify({
    errors, state: await popup.evaluate(() => chrome.storage.session.get(null)),
    ip: await worker.evaluate(() => globalThis.testIp)
  }));
  assert.equal(await popup.evaluate(() => typeof window.L), 'undefined');
  assert.equal(tiles.length, 0);
  const toggle = popup.locator('#map-toggle');
  await Promise.all([popup.waitForRequest('https://server.arcgisonline.com/**'), toggle.click()]);
  await popup.locator('#map .leaflet-marker-icon').waitFor();
  assert.ok(tiles.length > 0);
  await toggle.click();
  assert.equal(await popup.locator('#map').isVisible(), false);
  await toggle.click();
  await popup.locator('#map .leaflet-marker-icon').waitFor();
  assert.equal(await popup.locator('script[src="leaflet.js"]').count(), 1);

  const page = await context.newPage();
  await page.goto('https://example.org/');
  const waitZone = zone => page.waitForFunction(expected =>
    Intl.DateTimeFormat().resolvedOptions().timeZone === expected, zone);
  await waitZone('Asia/Tokyo');
  const coords = await page.evaluate(() => new Promise((resolve, reject) =>
    navigator.geolocation.getCurrentPosition(p => resolve([p.coords.latitude, p.coords.longitude]), reject)));
  assert.deepEqual(coords, [35, 139]);
  await popup.locator('#timezone-toggle').evaluate(input => input.click());
  await waitZone('UTC');
  await popup.locator('#timezone-toggle').evaluate(input => input.click());
  await waitZone('Asia/Tokyo');
  await toggle.click();
  await worker.evaluate(() => { globalThis.testIp = '2001:db8::2'; });
  const result = await popup.evaluate(() => chrome.runtime.sendMessage({ action: 'checkUpdate' }));
  assert.equal(result.updated, true);
  await popup.waitForFunction(() => document.querySelector('#ip').textContent === '2001:db8::2');
  assert.equal(await popup.locator('#map').isVisible(), false);
  assert.equal(await page.evaluate(() => new Promise((resolve, reject) =>
    navigator.geolocation.getCurrentPosition(p => resolve(p.coords.latitude), reject))), 36);
  assert.deepEqual(errors, []);
});
