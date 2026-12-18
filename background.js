function sanitizeTimeZone(tz) {
  if (typeof tz !== 'string') return '';
  const trimmed = tz.trim();
  if (!trimmed) return '';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed });
    return trimmed;
  } catch (_) {
    return '';
  }
}

const GEO_PROVIDERS = [
  {
    name: 'ipwho.is',
    url: 'https://ipwho.is/',
    parse: (data) => {
      if (!data || data.success === false) return null;
      const latitude = Number(data.latitude);
      const longitude = Number(data.longitude);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
      const tzRaw = data.timezone && typeof data.timezone === 'object' ? data.timezone.id : data.timezone;
      const ispRaw = data.connection && typeof data.connection === 'object'
        ? (data.connection.isp || data.connection.org || '')
        : '';
      return {
        ip: data.ip || '',
        country: data.country || 'Unknown',
        countryCode: (data.country_code || '').toUpperCase(),
        city: data.city || '',
        region: data.region || '',
        timezone: sanitizeTimeZone(tzRaw),
        isp: String(ispRaw || '').trim(),
        latitude,
        longitude
      };
    }
  },
  {
    name: 'ipapi.co',
    url: 'https://ipapi.co/json/',
    parse: (data) => {
      if (!data || data.error) return null;
      const latitude = Number(data.latitude);
      const longitude = Number(data.longitude);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
      return {
        ip: data.ip || '',
        country: data.country_name || data.country || 'Unknown',
        countryCode: (data.country_code || '').toUpperCase(),
        city: data.city || '',
        region: data.region || '',
        timezone: sanitizeTimeZone(data.timezone),
        isp: String(data.org || '').trim(),
        latitude,
        longitude
      };
    }
  },
  {
    name: 'geojs.io',
    url: 'https://get.geojs.io/v1/ip/geo.json',
    parse: (data) => {
      if (!data) return null;
      const latitude = Number(data.latitude);
      const longitude = Number(data.longitude);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
      return {
        ip: data.ip || '',
        country: data.country || 'Unknown',
        countryCode: (data.country_code || '').toUpperCase(),
        city: data.city || '',
        region: data.region || '',
        timezone: sanitizeTimeZone(data.timezone),
        isp: String(data.organization_name || data.organization || '').trim(),
        latitude,
        longitude
      };
    }
  }
];

const IP_TRACE_PROVIDERS = [
  {
    url: 'https://www.cloudflare.com/cdn-cgi/trace',
    parse: (text) => {
      const ipMatch = text.match(/^ip=(.+)$/m);
      if (!ipMatch) return null;
      const locMatch = text.match(/^loc=(.+)$/m);
      const coloMatch = text.match(/^colo=(.+)$/m);
      return {
        ip: ipMatch[1].trim(),
        loc: locMatch ? locMatch[1].trim().toUpperCase() : '',
        colo: coloMatch ? coloMatch[1].trim().toUpperCase() : ''
      };
    }
  },
  {
    url: 'https://api64.ipify.org',
    parse: (text) => {
      const ip = text.trim();
      return ip ? { ip, loc: '', colo: '' } : null;
    }
  }
];

const ALARM_NAME = 'updateGeoAlarm';
const CHECK_COOLDOWN_MS = 10 * 1000;
const TRACE_TIMEOUT_MS = 4000;
const GEO_TIMEOUT_MS = 4500;
const PROVIDER_COOLDOWN_MS = 5 * 60 * 1000;

const WEBRTC_TEST_URL = 'https://browserleaks.com/webrtc';
const WEBRTC_CONTEXT_MENU_ID = 'test-webrtc-leak';
const SHORTCUTS_URL = 'chrome://extensions/shortcuts';

const VALID_CN_MODES = new Set(['privacy', 'pause', 'ip']);
const DEFAULT_CN_MODE = 'privacy';

const VALID_WEBRTC_POLICIES = new Set([
  'default_public_and_private_interfaces',
  'default_public_interface_only',
  'disable_non_proxied_udp'
]);

const DEFAULT_WEBRTC_CONFIG = {
  enabled: true,
  policy: 'disable_non_proxied_udp',
  blockSupport: true,
  blockMediaDevices: false,
  blockAdditional: false
};

const WEBRTC_SCRIPTS = [
  {
    id: 'webrtc-support-detection',
    configKey: 'blockSupport',
    file: 'webrtc/support_detection.js'
  },
  {
    id: 'webrtc-media-devices',
    configKey: 'blockMediaDevices',
    file: 'webrtc/media_devices.js'
  },
  {
    id: 'webrtc-additional-objects',
    configKey: 'blockAdditional',
    file: 'webrtc/additional_objects.js'
  }
];

const PAGE_SPOOF_SCRIPTS = [
  {
    id: 'page-spoof-main',
    file: 'content/page_spoof.js',
    world: 'MAIN'
  },
  {
    id: 'page-spoof-bridge',
    file: 'content/storage_bridge.js',
    world: 'ISOLATED'
  }
];

const FALLBACK_LOCATION = {
  latitude: 0.00,
  longitude: 0.00,
  country: '中国 (隐私保护)',
  countryCode: 'CN'
};

let inFlightCheck = null;
let inFlightIsForce = false;
let webrtcSyncQueue = Promise.resolve();
let pageSpoofScriptQueue = Promise.resolve();

// 注入到 MAIN world 推送最新定位与时区配置（由 content/page_spoof.js 接收执行）
const pushSpoofConfigToPage = (payload) => {
  const state = window[Symbol.for('__ip_geo_sync_state__')];
  if (state && typeof state.applyConfig === 'function') {
    state.applyConfig(payload);
  }
};

function isInjectableUrl(url) {
  return typeof url === 'string' && (url.startsWith('http://') || url.startsWith('https://'));
}

function normalizeCnMode(raw) {
  return VALID_CN_MODES.has(raw) ? raw : DEFAULT_CN_MODE;
}

function normalizeWebRtcConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const policy = VALID_WEBRTC_POLICIES.has(src.policy)
    ? src.policy
    : DEFAULT_WEBRTC_CONFIG.policy;
  return {
    enabled: typeof src.enabled === 'boolean' ? src.enabled : DEFAULT_WEBRTC_CONFIG.enabled,
    policy,
    blockSupport: typeof src.blockSupport === 'boolean' ? src.blockSupport : DEFAULT_WEBRTC_CONFIG.blockSupport,
    blockMediaDevices: typeof src.blockMediaDevices === 'boolean' ? src.blockMediaDevices : DEFAULT_WEBRTC_CONFIG.blockMediaDevices,
    blockAdditional: typeof src.blockAdditional === 'boolean' ? src.blockAdditional : DEFAULT_WEBRTC_CONFIG.blockAdditional
  };
}

function buildLocationForCnMode(parsed, cnMode, traceIp, source) {
  const normalizedCnMode = normalizeCnMode(cnMode);
  const isCN = parsed.countryCode === 'CN';
  const base = {
    ip: parsed.ip || traceIp || '',
    countryCode: parsed.countryCode,
    region: parsed.region || '',
    timezone: parsed.timezone || '',
    isp: parsed.isp || '',
    source,
    rawCountry: parsed.country,
    rawCity: parsed.city || '',
    rawRegion: parsed.region || '',
    rawLatitude: parsed.latitude,
    rawLongitude: parsed.longitude
  };

  if (isCN && normalizedCnMode === 'privacy') {
    return {
      ...base,
      country: FALLBACK_LOCATION.country,
      city: '',
      latitude: FALLBACK_LOCATION.latitude,
      longitude: FALLBACK_LOCATION.longitude,
      cnAppliedMode: 'privacy'
    };
  }

  return {
    ...base,
    country: parsed.country,
    city: parsed.city || '',
    latitude: parsed.latitude,
    longitude: parsed.longitude,
    cnAppliedMode: isCN ? normalizedCnMode : null
  };
}

function computePageSpoofPayload({ enabled, timezoneEnabled, cnMode, lastLocation }) {
  const loc = lastLocation;
  const isCN = Boolean(loc && String(loc.countryCode || '').toUpperCase() === 'CN');
  const normalizedCnMode = normalizeCnMode(cnMode);
  const pausedByCn = isCN && normalizedCnMode === 'pause';

  const geoActive =
    enabled !== false &&
    !pausedByCn &&
    Boolean(loc && typeof loc.latitude === 'number' && typeof loc.longitude === 'number');

  const tzActive =
    timezoneEnabled !== false &&
    !pausedByCn &&
    Boolean(loc && typeof loc.timezone === 'string' && loc.timezone);

  return {
    geoActive,
    latitude: geoActive ? loc.latitude : null,
    longitude: geoActive ? loc.longitude : null,
    tzActive,
    timeZone: tzActive ? loc.timezone : null,
    pausedByCn
  };
}

function privacySettingSet(setting, details) {
  return new Promise((resolve) => {
    try {
      setting.set(details, () => {
        const err = chrome.runtime.lastError;
        resolve({ ok: !err, error: err ? err.message : null });
      });
    } catch (err) {
      resolve({ ok: false, error: err.message });
    }
  });
}

function privacySettingGet(setting) {
  return new Promise((resolve) => {
    try {
      setting.get({}, (details) => {
        const err = chrome.runtime.lastError;
        if (err || !details) {
          resolve({ value: null, levelOfControl: 'unknown', error: err ? err.message : null });
          return;
        }
        resolve(details);
      });
    } catch (err) {
      resolve({ value: null, levelOfControl: 'unknown', error: err.message });
    }
  });
}

async function getWebRtcPrivacyStatus() {
  const policySetting = chrome.privacy && chrome.privacy.network && chrome.privacy.network.webRTCIPHandlingPolicy;
  if (!policySetting) {
    return {
      supported: false,
      effectivePolicy: null,
      levelOfControl: 'not_controllable'
    };
  }
  const details = await privacySettingGet(policySetting);
  return {
    supported: true,
    effectivePolicy: details.value,
    levelOfControl: details.levelOfControl
  };
}

async function applyWebRtcPrivacyPolicy(config) {
  const targetPolicy = config.enabled ? config.policy : 'default';
  const networkPrivacy = chrome.privacy && chrome.privacy.network;
  if (!networkPrivacy) {
    return {
      supported: false,
      targetPolicy,
      effectivePolicy: null,
      levelOfControl: 'not_controllable'
    };
  }

  if (networkPrivacy.webRTCMultipleRoutesEnabled) {
    await privacySettingSet(networkPrivacy.webRTCMultipleRoutesEnabled, {
      scope: 'regular',
      value: !config.enabled
    });
  }

  if (!networkPrivacy.webRTCIPHandlingPolicy) {
    return {
      supported: false,
      targetPolicy,
      effectivePolicy: null,
      levelOfControl: 'not_controllable'
    };
  }

  await privacySettingSet(networkPrivacy.webRTCIPHandlingPolicy, {
    scope: 'regular',
    value: targetPolicy
  });
  const current = await privacySettingGet(networkPrivacy.webRTCIPHandlingPolicy);
  return {
    supported: true,
    targetPolicy,
    effectivePolicy: current.value,
    levelOfControl: current.levelOfControl
  };
}

async function syncWebRtcContentScripts(config) {
  if (!chrome.scripting || !chrome.scripting.getRegisteredContentScripts) {
    return;
  }

  const allIds = WEBRTC_SCRIPTS.map((item) => item.id);
  const desired = config.enabled
    ? WEBRTC_SCRIPTS.filter((item) => Boolean(config[item.configKey]))
    : [];
  const desiredIds = new Set(desired.map((item) => item.id));

  try {
    const existing = await chrome.scripting.getRegisteredContentScripts({ ids: allIds });
    const existingIds = new Set(existing.map((item) => item.id));

    const toRemove = existing
      .map((item) => item.id)
      .filter((id) => !desiredIds.has(id));
    if (toRemove.length > 0) {
      await chrome.scripting.unregisterContentScripts({ ids: toRemove });
    }

    const toAdd = desired
      .filter((item) => !existingIds.has(item.id))
      .map((item) => ({
        id: item.id,
        js: [item.file],
        matches: ['http://*/*', 'https://*/*'],
        allFrames: true,
        runAt: 'document_start',
        world: 'MAIN',
        persistAcrossSessions: true
      }));
    if (toAdd.length > 0) {
      await chrome.scripting.registerContentScripts(toAdd);
    }
  } catch (err) {
    console.warn('同步 WebRTC 拦截脚本失败:', err);
  }
}

function syncPageSpoofContentScripts(enabledOverride, timezoneEnabledOverride) {
  const run = async () => {
    if (!chrome.scripting || !chrome.scripting.getRegisteredContentScripts) {
      return;
    }

    let enabled = enabledOverride;
    let timezoneEnabled = timezoneEnabledOverride;
    if (typeof enabled !== 'boolean' || typeof timezoneEnabled !== 'boolean') {
      const stored = await chrome.storage.local.get(['enabled', 'timezoneEnabled']);
      if (typeof enabled !== 'boolean') enabled = stored.enabled !== false;
      if (typeof timezoneEnabled !== 'boolean') timezoneEnabled = stored.timezoneEnabled !== false;
    }

    const shouldRegister = enabled || timezoneEnabled;
    const allIds = PAGE_SPOOF_SCRIPTS.map((item) => item.id);

    try {
      const existing = await chrome.scripting.getRegisteredContentScripts({ ids: allIds });
      const existingIds = new Set(existing.map((item) => item.id));

      if (!shouldRegister) {
        if (existing.length > 0) {
          await chrome.scripting.unregisterContentScripts({
            ids: existing.map((item) => item.id)
          });
        }
        return;
      }

      const toAdd = PAGE_SPOOF_SCRIPTS
        .filter((item) => !existingIds.has(item.id))
        .map((item) => ({
          id: item.id,
          js: [item.file],
          matches: ['http://*/*', 'https://*/*'],
          allFrames: true,
          runAt: 'document_start',
          world: item.world,
          persistAcrossSessions: true
        }));

      if (toAdd.length > 0) {
        await chrome.scripting.registerContentScripts(toAdd);
      }
    } catch (err) {
      console.warn('同步页面定位/时区脚本失败:', err);
    }
  };

  const next = pageSpoofScriptQueue.then(run, run);
  pageSpoofScriptQueue = next.catch(() => {});
  return next;
}

function syncWebRtcProtection(configOverride) {
  const run = async () => {
    let config = configOverride;
    if (!config) {
      const stored = await chrome.storage.local.get('webrtcConfig');
      config = normalizeWebRtcConfig(stored.webrtcConfig);
    } else {
      config = normalizeWebRtcConfig(config);
    }

    const [privacyStatus] = await Promise.all([
      applyWebRtcPrivacyPolicy(config),
      syncWebRtcContentScripts(config)
    ]);

    await syncBadge({ webrtcConfigOverride: config });
    return { ok: true, config, privacyStatus };
  };

  const next = webrtcSyncQueue.then(run, run);
  webrtcSyncQueue = next.catch(() => {});
  return next;
}

async function updateWebRtcConfig(patch = {}) {
  const stored = await chrome.storage.local.get('webrtcConfig');
  const current = normalizeWebRtcConfig(stored.webrtcConfig);
  const next = { ...current };

  if (typeof patch.policy === 'string') {
    if (patch.policy === 'default') {
      next.enabled = false;
    } else if (VALID_WEBRTC_POLICIES.has(patch.policy)) {
      next.policy = patch.policy;
      if (typeof patch.enabled !== 'boolean') {
        next.enabled = true;
      }
    }
  }

  if (typeof patch.enabled === 'boolean') {
    next.enabled = patch.enabled;
  }
  if (typeof patch.blockSupport === 'boolean') {
    next.blockSupport = patch.blockSupport;
  }
  if (typeof patch.blockMediaDevices === 'boolean') {
    next.blockMediaDevices = patch.blockMediaDevices;
  }
  if (typeof patch.blockAdditional === 'boolean') {
    next.blockAdditional = patch.blockAdditional;
  }

  const normalized = normalizeWebRtcConfig(next);
  await chrome.storage.local.set({ webrtcConfig: normalized });
  return await syncWebRtcProtection(normalized);
}

async function getWebRtcStatus() {
  const stored = await chrome.storage.local.get('webrtcConfig');
  const config = normalizeWebRtcConfig(stored.webrtcConfig);
  const privacyStatus = await getWebRtcPrivacyStatus();
  return { ok: true, config, privacyStatus };
}

function setupContextMenus() {
  if (!chrome.contextMenus) return;
  chrome.contextMenus.removeAll(() => {
    void chrome.runtime.lastError;
    chrome.contextMenus.create(
      {
        id: WEBRTC_CONTEXT_MENU_ID,
        title: '测试 WebRTC 泄漏',
        contexts: ['action']
      },
      () => {
        void chrome.runtime.lastError;
      }
    );
  });
}

async function syncBadge({
  enabledOverride,
  locationOverride,
  webrtcConfigOverride,
  timezoneEnabledOverride,
  cnModeOverride
} = {}) {
  const data = await chrome.storage.local.get([
    'enabled',
    'lastLocation',
    'webrtcConfig',
    'timezoneEnabled',
    'cnMode'
  ]);
  const enabled = typeof enabledOverride === 'boolean' ? enabledOverride : data.enabled !== false;
  const location = locationOverride !== undefined ? locationOverride : data.lastLocation;
  const webrtcConfig = webrtcConfigOverride
    ? normalizeWebRtcConfig(webrtcConfigOverride)
    : normalizeWebRtcConfig(data.webrtcConfig);
  const timezoneEnabled = typeof timezoneEnabledOverride === 'boolean'
    ? timezoneEnabledOverride
    : data.timezoneEnabled !== false;
  const cnMode = cnModeOverride ? normalizeCnMode(cnModeOverride) : normalizeCnMode(data.cnMode);

  const isCN = Boolean(location && String(location.countryCode || '').toUpperCase() === 'CN');
  const pausedByCn = isCN && cnMode === 'pause';

  const tzLabel = !timezoneEnabled
    ? '已关闭'
    : pausedByCn
      ? '国内自动暂停'
      : (location && location.timezone ? location.timezone : '待同步');
  const suffix = ` · 时区: ${tzLabel} · WebRTC: ${webrtcConfig.enabled ? '已开启' : '已关闭'}`;

  if (!enabled) {
    await chrome.action.setBadgeText({ text: 'OFF' });
    await chrome.action.setBadgeBackgroundColor({ color: '#64748b' });
    if (chrome.action.setBadgeTextColor) {
      await chrome.action.setBadgeTextColor({ color: '#ffffff' });
    }
    await chrome.action.setTitle({ title: `IP 定位（已暂停 · 使用真实定位）${suffix}` });
    return;
  }

  const code = location && location.countryCode ? String(location.countryCode).toUpperCase().slice(0, 4) : '';
  await chrome.action.setBadgeText({ text: code });
  if (code) {
    const bgColor = code === 'CN'
      ? (pausedByCn ? '#475569' : '#0f766e')
      : '#2563eb';
    await chrome.action.setBadgeBackgroundColor({ color: bgColor });
    if (chrome.action.setBadgeTextColor) {
      await chrome.action.setBadgeTextColor({ color: '#ffffff' });
    }
  }

  const place = location
    ? (location.city && location.city !== location.country ? `${location.country} · ${location.city}` : (location.country || code))
    : '';
  const cnPauseNote = pausedByCn ? '（国内自动暂停）' : '';
  const title = location
    ? `IP 定位: ${place}${cnPauseNote}${location.ip ? ` (${location.ip})` : ''}${suffix}`
    : `IP 定位${suffix}`;
  await chrome.action.setTitle({ title });
}

async function fetchWithTimeout(url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { cache: 'no-store', signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function expandIpv6Prefix48(ip) {
  const clean = ip.split('%')[0].trim().toLowerCase();
  const halves = clean.split('::');
  if (halves.length > 2) return clean;
  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':').filter(Boolean) : [];
  const missing = halves.length === 2 ? Math.max(0, 8 - left.length - right.length) : 0;
  const groups = [...left, ...Array(missing).fill('0'), ...right];
  if (groups.length < 3) return clean;
  return groups.slice(0, 3).map((g) => g.padStart(4, '0')).join(':');
}

function buildTraceFingerprint(trace) {
  if (!trace || !trace.ip) return '';
  if (trace.ip.includes(':')) {
    const prefix48 = expandIpv6Prefix48(trace.ip);
    return `v6:${prefix48}|${trace.loc || ''}|${trace.colo || ''}`;
  }
  return `v4:${trace.ip}`;
}

async function fetchCurrentTrace() {
  for (const provider of IP_TRACE_PROVIDERS) {
    try {
      const response = await fetchWithTimeout(provider.url, TRACE_TIMEOUT_MS);
      if (!response.ok) continue;
      const parsed = provider.parse(await response.text());
      if (parsed && parsed.ip) {
        return {
          ...parsed,
          fingerprint: buildTraceFingerprint(parsed)
        };
      }
    } catch (_) {
      // 尝试下一个轻量 IP 探测源
    }
  }
  return null;
}

async function getProviderFailures() {
  try {
    if (chrome.storage.session) {
      const { providerFailures } = await chrome.storage.session.get('providerFailures');
      return providerFailures && typeof providerFailures === 'object' ? providerFailures : {};
    }
  } catch (_) {}
  return {};
}

async function saveProviderFailures(failures) {
  try {
    if (chrome.storage.session) {
      await chrome.storage.session.set({ providerFailures: failures });
    }
  } catch (_) {}
}

async function fetchGeoFromProviders() {
  const now = Date.now();
  const failures = await getProviderFailures();
  let failuresChanged = false;

  // 保持精度优先顺序，同时将 5 分钟内刚失败过的源临时排后，避免每次刷新都撞超时
  const orderedProviders = [...GEO_PROVIDERS].sort((a, b) => {
    const aCooling = failures[a.name] && now - failures[a.name] < PROVIDER_COOLDOWN_MS ? 1 : 0;
    const bCooling = failures[b.name] && now - failures[b.name] < PROVIDER_COOLDOWN_MS ? 1 : 0;
    return aCooling - bCooling;
  });

  let lastError = '所有定位服务均不可用';
  for (const provider of orderedProviders) {
    try {
      const response = await fetchWithTimeout(provider.url, GEO_TIMEOUT_MS);
      if (!response.ok) {
        lastError = `${provider.name} HTTP ${response.status}`;
        failures[provider.name] = now;
        failuresChanged = true;
        continue;
      }
      const data = await response.json();
      const parsed = provider.parse(data);
      if (parsed) {
        if (failures[provider.name]) {
          delete failures[provider.name];
          failuresChanged = true;
        }
        if (failuresChanged) {
          await saveProviderFailures(failures);
        }
        return { ok: true, data: parsed, source: provider.name };
      }
      lastError = `${provider.name} 返回数据无效`;
      failures[provider.name] = now;
      failuresChanged = true;
    } catch (err) {
      lastError = `${provider.name}: ${err.message}`;
      failures[provider.name] = now;
      failuresChanged = true;
    }
  }

  if (failuresChanged) {
    await saveProviderFailures(failures);
  }
  return { ok: false, error: lastError };
}

async function getLastCheckAt() {
  try {
    if (chrome.storage.session) {
      const { lastCheckAt } = await chrome.storage.session.get('lastCheckAt');
      return typeof lastCheckAt === 'number' ? lastCheckAt : 0;
    }
  } catch (_) {}
  return 0;
}

async function setLastCheckAt(ts) {
  try {
    if (chrome.storage.session) {
      await chrome.storage.session.set({ lastCheckAt: ts });
    }
  } catch (_) {}
}

async function applySpoofToTab(tabId, payloadOverride, { skipIfInactive = false } = {}) {
  let payload = payloadOverride;
  if (!payload) {
    const stored = await chrome.storage.local.get([
      'enabled',
      'timezoneEnabled',
      'cnMode',
      'lastLocation'
    ]);
    payload = computePageSpoofPayload(stored);
  }

  if (skipIfInactive && !payload.geoActive && !payload.tzActive) {
    return;
  }

  try {
    if (payload.geoActive || payload.tzActive) {
      await chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        files: ['content/page_spoof.js'],
        injectImmediately: true,
        world: 'MAIN'
      });
    }
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: pushSpoofConfigToPage,
      args: [payload],
      injectImmediately: true,
      world: 'MAIN'
    });
  } catch (_) {
    // 忽略受限页面或已关闭标签页的注入失败
  }
}

async function updateAllTabs(stateOverride) {
  const stored = stateOverride || await chrome.storage.local.get([
    'enabled',
    'timezoneEnabled',
    'cnMode',
    'lastLocation'
  ]);
  const payload = computePageSpoofPayload(stored);

  const tabs = await chrome.tabs.query({});
  const tasks = [];
  for (const tab of tabs) {
    if (!tab.id || !isInjectableUrl(tab.url)) continue;
    tasks.push(applySpoofToTab(tab.id, payload));
  }
  await Promise.allSettled(tasks);
}

async function updateGeolocation({ forceUpdate = false, knownTrace = null } = {}) {
  try {
    const {
      lastLocation: oldLocation,
      enabled,
      timezoneEnabled,
      cnMode
    } = await chrome.storage.local.get(['lastLocation', 'enabled', 'timezoneEnabled', 'cnMode']);
    const normalizedCnMode = normalizeCnMode(cnMode);

    const [geoResult, trace] = await Promise.all([
      fetchGeoFromProviders(),
      knownTrace ? Promise.resolve(knownTrace) : fetchCurrentTrace()
    ]);

    if (!geoResult.ok) {
      console.warn('地理位置查询失败:', geoResult.error);
      return { ok: false, updated: false, error: geoResult.error };
    }

    const traceIp = trace && trace.ip ? trace.ip : '';
    const locationToSet = buildLocationForCnMode(
      geoResult.data,
      normalizedCnMode,
      traceIp,
      geoResult.source
    );

    const storagePatch = {};
    if (trace && trace.fingerprint) {
      storagePatch.lastTraceFingerprint = trace.fingerprint;
      storagePatch.lastTraceIp = traceIp;
    }

    const locationUnchanged = !forceUpdate
      && oldLocation
      && locationToSet.latitude === oldLocation.latitude
      && locationToSet.longitude === oldLocation.longitude
      && locationToSet.ip === oldLocation.ip
      && locationToSet.countryCode === oldLocation.countryCode
      && locationToSet.timezone === (oldLocation.timezone || '')
      && locationToSet.city === (oldLocation.city || '')
      && locationToSet.isp === (oldLocation.isp || '')
      && locationToSet.cnAppliedMode === (oldLocation.cnAppliedMode ?? null);

    if (locationUnchanged) {
      if (Object.keys(storagePatch).length > 0) {
        await chrome.storage.local.set(storagePatch);
      }
      await syncBadge({
        enabledOverride: enabled !== false,
        locationOverride: oldLocation,
        timezoneEnabledOverride: timezoneEnabled !== false,
        cnModeOverride: normalizedCnMode
      });
      return { ok: true, updated: false };
    }

    const nowTs = Date.now();
    const savedLocation = {
      ...locationToSet,
      updatedAt: nowTs,
      updateTime: new Date(nowTs).toLocaleString()
    };
    storagePatch.lastLocation = savedLocation;

    await chrome.storage.local.set(storagePatch);
    await syncBadge({
      enabledOverride: enabled !== false,
      locationOverride: savedLocation,
      timezoneEnabledOverride: timezoneEnabled !== false,
      cnModeOverride: normalizedCnMode
    });
    console.log(
      `位置已更新为: ${savedLocation.country}${savedLocation.city ? ' · ' + savedLocation.city : ''} (${savedLocation.latitude}, ${savedLocation.longitude}) [${savedLocation.ip}] TZ:${savedLocation.timezone || 'N/A'} via ${savedLocation.source}`
    );

    await updateAllTabs({
      enabled: enabled !== false,
      timezoneEnabled: timezoneEnabled !== false,
      cnMode: normalizedCnMode,
      lastLocation: savedLocation
    });

    const dataChanged = !oldLocation
      || savedLocation.ip !== oldLocation.ip
      || savedLocation.latitude !== oldLocation.latitude
      || savedLocation.longitude !== oldLocation.longitude
      || savedLocation.countryCode !== oldLocation.countryCode
      || savedLocation.timezone !== (oldLocation.timezone || '')
      || savedLocation.city !== (oldLocation.city || '')
      || savedLocation.isp !== (oldLocation.isp || '');

    return { ok: true, updated: dataChanged };
  } catch (error) {
    console.error('后台更新地理位置失败:', error);
    return { ok: false, updated: false, error: error.message };
  }
}

async function checkIpAndUpdate(reason = 'event', { bypassCooldown = false, forceGeo = false } = {}) {
  while (inFlightCheck) {
    if (!forceGeo || inFlightIsForce) {
      return inFlightCheck;
    }
    // 手动强制刷新时，循环等待前序非强制检测结束后再抢占执行
    await inFlightCheck.catch(() => {});
  }

  inFlightIsForce = forceGeo;
  inFlightCheck = (async () => {
    try {
      const now = Date.now();
      if (!bypassCooldown && !forceGeo) {
        const lastCheckAt = await getLastCheckAt();
        if (now - lastCheckAt < CHECK_COOLDOWN_MS) {
          return { ok: true, updated: false };
        }
      }
      await setLastCheckAt(now);

      if (forceGeo) {
        return await updateGeolocation({ forceUpdate: true });
      }

      const {
        lastLocation,
        lastTraceFingerprint,
        enabled,
        timezoneEnabled
      } = await chrome.storage.local.get(['lastLocation', 'lastTraceFingerprint', 'enabled', 'timezoneEnabled']);

      if (enabled === false && timezoneEnabled === false) {
        await syncBadge({
          enabledOverride: false,
          locationOverride: lastLocation,
          timezoneEnabledOverride: false
        });
        return { ok: true, updated: false };
      }

      if (!lastLocation || !lastLocation.countryCode || !('timezone' in lastLocation)) {
        return await updateGeolocation({ forceUpdate: true });
      }

      const currentTrace = await fetchCurrentTrace();
      if (!currentTrace || !currentTrace.fingerprint) {
        return { ok: false, updated: false, error: '无法检测当前公网 IP' };
      }

      if (lastTraceFingerprint && currentTrace.fingerprint === lastTraceFingerprint) {
        await syncBadge({
          enabledOverride: enabled !== false,
          locationOverride: lastLocation,
          timezoneEnabledOverride: timezoneEnabled !== false
        });
        return { ok: true, updated: false };
      }

      console.log(`检测到出口变化 (${reason}): ${lastTraceFingerprint || '无'} -> ${currentTrace.fingerprint}`);
      return await updateGeolocation({ forceUpdate: true, knownTrace: currentTrace });
    } finally {
      inFlightCheck = null;
      inFlightIsForce = false;
    }
  })();

  return inFlightCheck;
}

async function setSpoofingEnabled(enabled) {
  await chrome.storage.local.set({ enabled });
  const stored = await chrome.storage.local.get(['lastLocation', 'timezoneEnabled', 'cnMode']);
  const tzEnabled = stored.timezoneEnabled !== false;
  const cnMode = normalizeCnMode(stored.cnMode);

  await syncPageSpoofContentScripts(enabled, tzEnabled);
  await syncBadge({
    enabledOverride: enabled,
    locationOverride: stored.lastLocation,
    timezoneEnabledOverride: tzEnabled,
    cnModeOverride: cnMode
  });
  await updateAllTabs({
    enabled,
    timezoneEnabled: tzEnabled,
    cnMode,
    lastLocation: stored.lastLocation
  });

  if (enabled) {
    checkIpAndUpdate('resume', { bypassCooldown: true });
  }
  return { ok: true, enabled };
}

async function setTimezoneEnabled(timezoneEnabled) {
  await chrome.storage.local.set({ timezoneEnabled });
  const stored = await chrome.storage.local.get(['lastLocation', 'enabled', 'cnMode']);
  const geoEnabled = stored.enabled !== false;
  const cnMode = normalizeCnMode(stored.cnMode);

  await syncPageSpoofContentScripts(geoEnabled, timezoneEnabled);
  await syncBadge({
    enabledOverride: geoEnabled,
    locationOverride: stored.lastLocation,
    timezoneEnabledOverride: timezoneEnabled,
    cnModeOverride: cnMode
  });
  await updateAllTabs({
    enabled: geoEnabled,
    timezoneEnabled,
    cnMode,
    lastLocation: stored.lastLocation
  });

  if (timezoneEnabled && (!stored.lastLocation || !stored.lastLocation.timezone)) {
    checkIpAndUpdate('timezone-enable', { bypassCooldown: true, forceGeo: true });
  }
  return { ok: true, timezoneEnabled };
}

async function setCnMode(rawMode) {
  const cnMode = normalizeCnMode(rawMode);
  await chrome.storage.local.set({ cnMode });
  const stored = await chrome.storage.local.get(['lastLocation', 'enabled', 'timezoneEnabled']);
  const geoEnabled = stored.enabled !== false;
  const tzEnabled = stored.timezoneEnabled !== false;
  let loc = stored.lastLocation;

  const isCN = Boolean(loc && String(loc.countryCode || '').toUpperCase() === 'CN');
  if (isCN) {
    if (typeof loc.rawLatitude === 'number' && typeof loc.rawLongitude === 'number') {
      const rebuilt = buildLocationForCnMode(
        {
          ip: loc.ip,
          country: loc.rawCountry || 'China',
          countryCode: 'CN',
          city: loc.rawCity || '',
          region: loc.rawRegion || loc.region || '',
          timezone: loc.timezone || '',
          isp: loc.isp || '',
          latitude: loc.rawLatitude,
          longitude: loc.rawLongitude
        },
        cnMode,
        loc.ip,
        loc.source
      );
      loc = {
        ...rebuilt,
        updatedAt: loc.updatedAt,
        updateTime: loc.updateTime
      };
      await chrome.storage.local.set({ lastLocation: loc });
    } else {
      // 旧版缓存没有 rawLatitude，主动刷新一次获取完整坐标
      await checkIpAndUpdate('cn-mode', { bypassCooldown: true, forceGeo: true });
      return { ok: true, cnMode };
    }
  }

  await syncBadge({
    enabledOverride: geoEnabled,
    locationOverride: loc,
    timezoneEnabledOverride: tzEnabled,
    cnModeOverride: cnMode
  });
  await updateAllTabs({
    enabled: geoEnabled,
    timezoneEnabled: tzEnabled,
    cnMode,
    lastLocation: loc
  });
  return { ok: true, cnMode };
}

// 页面加载时兜底同步最新配置，并按节流检测 IP 是否变更
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'loading' && isInjectableUrl(tab.url)) {
    applySpoofToTab(tabId, undefined, { skipIfInactive: true });
    checkIpAndUpdate('navigation');
  }
});

// 切回 Chrome 窗口时检测（例如刚在代理软件中切完节点）
if (chrome.windows && chrome.windows.onFocusChanged) {
  chrome.windows.onFocusChanged.addListener((windowId) => {
    if (windowId !== chrome.windows.WINDOW_ID_NONE) {
      checkIpAndUpdate('focus');
    }
  });
}

// 低频 30 分钟兜底检查（先比对轻量 IP，未变化不耗定位额度）
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) {
    checkIpAndUpdate('alarm', { bypassCooldown: true });
  }
});

if (chrome.contextMenus && chrome.contextMenus.onClicked) {
  chrome.contextMenus.onClicked.addListener((info) => {
    if (info.menuItemId === WEBRTC_CONTEXT_MENU_ID) {
      chrome.tabs.create({ url: WEBRTC_TEST_URL });
    }
  });
}

if (chrome.commands && chrome.commands.onCommand) {
  chrome.commands.onCommand.addListener(async (command) => {
    if (command === 'toggle-geo') {
      const { enabled } = await chrome.storage.local.get('enabled');
      await setSpoofingEnabled(enabled === false);
    } else if (command === 'toggle-timezone') {
      const { timezoneEnabled } = await chrome.storage.local.get('timezoneEnabled');
      await setTimezoneEnabled(timezoneEnabled === false);
    } else if (command === 'toggle-webrtc') {
      const { webrtcConfig } = await chrome.storage.local.get('webrtcConfig');
      const current = normalizeWebRtcConfig(webrtcConfig);
      await updateWebRtcConfig({ enabled: !current.enabled });
    }
  });
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'manualUpdate') {
    (async () => {
      const result = await checkIpAndUpdate('manual', { bypassCooldown: true, forceGeo: true });
      sendResponse({ status: result.ok ? 'ok' : 'error', ...result });
    })();
    return true;
  }
  if (request.action === 'checkUpdate') {
    (async () => {
      const result = await checkIpAndUpdate('popup', { bypassCooldown: true });
      sendResponse({ status: result.ok ? 'ok' : 'error', ...result });
    })();
    return true;
  }
  if (request.action === 'setEnabled') {
    (async () => {
      const result = await setSpoofingEnabled(Boolean(request.enabled));
      sendResponse({ status: 'ok', ...result });
    })();
    return true;
  }
  if (request.action === 'setTimezoneEnabled') {
    (async () => {
      const result = await setTimezoneEnabled(Boolean(request.enabled));
      sendResponse({ status: 'ok', ...result });
    })();
    return true;
  }
  if (request.action === 'setCnMode') {
    (async () => {
      const result = await setCnMode(request.cnMode);
      sendResponse({ status: 'ok', ...result });
    })();
    return true;
  }
  if (request.action === 'getWebRtcStatus') {
    (async () => {
      const result = await getWebRtcStatus();
      sendResponse({ status: 'ok', ...result });
    })();
    return true;
  }
  if (request.action === 'updateWebRtcConfig') {
    (async () => {
      const result = await updateWebRtcConfig(request.patch || {});
      sendResponse({ status: 'ok', ...result });
    })();
    return true;
  }
  if (request.action === 'openWebRtcTest') {
    chrome.tabs.create({ url: WEBRTC_TEST_URL });
    sendResponse({ status: 'ok' });
    return false;
  }
  if (request.action === 'openShortcuts') {
    chrome.tabs.create({ url: SHORTCUTS_URL });
    sendResponse({ status: 'ok' });
    return false;
  }
});

chrome.runtime.onInstalled.addListener(async () => {
  chrome.alarms.create(ALARM_NAME, { periodInMinutes: 30 });
  setupContextMenus();

  const stored = await chrome.storage.local.get(['webrtcConfig', 'timezoneEnabled', 'cnMode', 'enabled']);
  const initPatch = {};
  const normalizedWebRtc = normalizeWebRtcConfig(stored.webrtcConfig);
  if (!stored.webrtcConfig) initPatch.webrtcConfig = normalizedWebRtc;
  if (typeof stored.timezoneEnabled !== 'boolean') initPatch.timezoneEnabled = true;
  if (!VALID_CN_MODES.has(stored.cnMode)) initPatch.cnMode = DEFAULT_CN_MODE;
  if (Object.keys(initPatch).length > 0) {
    await chrome.storage.local.set(initPatch);
  }

  await syncPageSpoofContentScripts(
    stored.enabled !== false,
    typeof stored.timezoneEnabled === 'boolean' ? stored.timezoneEnabled : true
  );
  await syncWebRtcProtection(normalizedWebRtc);
  checkIpAndUpdate('installed', { bypassCooldown: true, forceGeo: true });
});

chrome.runtime.onStartup.addListener(async () => {
  chrome.alarms.create(ALARM_NAME, { periodInMinutes: 30 });
  setupContextMenus();
  await syncPageSpoofContentScripts();
  await syncWebRtcProtection();
  checkIpAndUpdate('startup', { bypassCooldown: true });
});
