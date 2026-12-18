import test from 'node:test';
import assert from 'node:assert/strict';
import * as providers from '../background/providers.js';
import * as location from '../background/location.js';

const geo = {
  ip: '192.0.2.1', latitude: 35, longitude: 139, country_code: 'JP',
  country: 'Japan', timezone: 'Asia/Tokyo'
};
const trace = 'ip=192.0.2.1\nloc=JP';
const json = data => Response.json(data);

function setup(respond, data = {}) {
  const requests = [];
  const injections = [];
  const event = { addListener() {} };
  const local = {
    get: async () => ({ ...data }),
    set: async patch => Object.assign(data, patch)
  };
  const chrome = {
    storage: { local },
    runtime: { onInstalled: event, onStartup: event, onMessage: event },
    alarms: { onAlarm: event },
    action: { setBadgeText() {}, setBadgeBackgroundColor() {}, setTitle() {} },
    tabs: { onUpdated: event, query: async () => [{ id: 1, url: 'https://example.org/' }] },
    scripting: { executeScript: async spec => injections.push(spec) }
  };
  const session = { traceFailures: {}, geoFailures: {} };
  chrome.storage.session = {
    get: async key => ({ [key]: structuredClone(session[key]) }),
    set: async patch => Object.assign(session, structuredClone(patch))
  };
  globalThis.chrome = chrome;
  globalThis.fetch = async (url, options) => {
    requests.push(url);
    return respond(url, options);
  };
  const worker = { ...providers, ...location };
  const refresh = () => worker.checkIpAndUpdate('manual', { forceGeo: true });
  return { worker, session, requests, injections, data, refresh };
}

test('正文读取卡住时仍按时中止', { timeout: 1000 }, async () => {
  const { worker } = setup((url, { signal }) => ({
    ok: true,
    text: () => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason));
    })
  }));
  await assert.rejects(worker.fetchWithTimeout('test', 10, 'text'), { name: 'AbortError' });
});

test('无效坐标自动降级，保留合法零坐标及数字字符串', async () => {
  const results = [{ latitude: null }, { longitude: 181 }, { latitude: '0', longitude: '-180' }];
  const { worker } = setup(() => json({ ...geo, ...results.shift() }));
  const result = await worker.fetchGeoFromProviders();
  assert.equal(result.source, 'geojs.io');
  assert.equal(result.data.latitude, 0);
  assert.equal(result.data.longitude, -180);
});

test('拒绝错误页并接受 IPv6', async () => {
  const { worker } = setup(url => new Response(url.includes('cloudflare') ? 'ip=999.1.1.1' : '2001:db8::1'));
  assert.equal((await worker.fetchCurrentTrace()).ip, '2001:db8::1');
  assert.equal(worker.isIpAddress('<html>'), false);
});

test('刷新中关闭同步后不再向页面发送坐标', async () => {
  let finish;
  const response = new Promise(resolve => { finish = resolve; });
  const { refresh, data, injections, requests } = setup(url => url.includes('cloudflare') ? new Response(trace) : response);
  const pending = refresh();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, 2);
  data.enabled = data.timezoneEnabled = false;
  finish(json(geo));
  assert.equal((await pending).ok, true);
  assert.equal(injections.length, 0);
});

test('暂停时自动检查不联网，手动刷新仍可执行', async () => {
  const { worker, requests, refresh } = setup(url => url.includes('cloudflare') ? new Response(trace) : json(geo),
    { enabled: false, timezoneEnabled: false });
  await worker.checkIpAndUpdate('installed', { forceGeo: true });
  assert.equal(requests.length, 0);
  assert.equal((await refresh()).ok, true);
  assert.equal(requests.length, 2);
});

test('并发刷新合并，位置和时区未变时跳过重复注入', async () => {
  const { refresh, requests, injections } = setup(url => url.includes('cloudflare') ? new Response(trace) : json(geo));
  await Promise.all([refresh(), refresh()]);
  assert.equal(requests.length, 2);
  assert.equal(injections.length, 2);
  assert.equal(injections[1].args[0].latitude, 35);
  await refresh();
  assert.equal(injections.length, 2);
});

test('探测失败时清除与新位置不匹配的旧指纹', async () => {
  const { refresh, data } = setup(url => url.includes('ipwho') ? json(geo) : new Response('error'),
    { lastTraceFingerprint: 'v4:192.0.2.2' });
  assert.equal((await refresh()).ok, true);
  assert.equal(data.lastTraceFingerprint, '');
});

test('国内隐私模式推送零坐标，暂停模式关闭定位和时区', async () => {
  const { worker, refresh, injections } = setup(url => url.includes('cloudflare')
    ? new Response(trace) : json({ ...geo, country_code: 'CN', timezone: 'Asia/Shanghai' }));
  await refresh();
  const payload = injections.at(-1).args[0];
  assert.equal(payload.latitude, 0);
  assert.equal(payload.longitude, 0);
  await worker.setCnMode('pause');
  const paused = injections.at(-1).args[0];
  assert.equal(paused.geoActive, false);
  assert.equal(paused.tzActive, false);
});

test('出口未变时只检查 IP', async () => {
  const { worker, requests } = setup(() => new Response(trace), {
    lastLocation: { countryCode: 'JP', timezone: 'Asia/Tokyo' },
    lastTraceFingerprint: 'v4:192.0.2.1'
  });
  assert.equal((await worker.checkIpAndUpdate('navigation')).updated, false);
  assert.equal(requests.length, 1);
});

test('完整 IPv6 区分同一 /48 下的地址，忽略等价写法和边缘机房变化', () => {
  const fingerprint = ip => providers.buildTraceFingerprint({ ip });
  assert.equal(fingerprint('2001:0DB8:0:0:0:0:0:1'), fingerprint('2001:db8::1'));
  assert.notEqual(fingerprint('2001:db8::1'), fingerprint('2001:db8::2'));
  assert.equal(fingerprint('::ffff:192.0.2.1'), fingerprint('::ffff:c000:201'));
  assert.equal(fingerprint('2001:db8::1'), providers.buildTraceFingerprint({ ip: '2001:db8::1', colo: 'NRT' }));
});

test('退避、熔断、单次恢复探测及成功复位', async t => {
  let now = 100000;
  t.mock.method(Date, 'now', () => now);
  let healthy = false;
  const { requests, session } = setup(() => healthy ? json(geo) : new Response('', { status: 503 }));
  for (const seconds of [15, 30, 300, 600, 1200, 1800, 1800]) {
    const before = requests.length;
    const result = await providers.fetchGeoFromProviders();
    assert.equal(result.retryAt, now + seconds * 1000);
    now = result.retryAt - 1;
    assert.equal((await providers.fetchGeoFromProviders()).ok, false);
    assert.equal(requests.length, before + 3);
    now++;
  }
  healthy = true;
  const before = requests.length;
  await Promise.all([providers.fetchGeoFromProviders(), providers.fetchGeoFromProviders()]);
  assert.equal(requests.length, before + 1);
  assert.equal(session.geoFailures[requests.at(-1)], undefined);
  healthy = false;
  assert.equal((await providers.fetchGeoFromProviders()).retryAt, now + 15000);
});

test('探测主源冷却时跳过主源，定位服务独立可用', async () => {
  const { requests } = setup(url => url.includes('ipify') ? new Response(geo.ip)
    : url.includes('cloudflare') ? new Response('error') : json(geo));
  await providers.fetchCurrentTrace();
  await providers.fetchCurrentTrace();
  assert.equal(requests.length, 3);
  assert.equal((await providers.fetchGeoFromProviders()).source, 'ipwho.is');
});
