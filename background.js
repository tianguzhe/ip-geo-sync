const GEO_PROVIDERS = [
  {
    name: 'ipwho.is',
    url: 'https://ipwho.is/',
    parse: (data) => {
      if (!data || data.success === false) return null;
      const latitude = Number(data.latitude);
      const longitude = Number(data.longitude);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
      return {
        ip: data.ip || '',
        country: data.country || 'Unknown',
        countryCode: (data.country_code || '').toUpperCase(),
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
      const match = text.match(/^ip=(.+)$/m);
      return match ? match[1].trim() : null;
    }
  },
  {
    url: 'https://api64.ipify.org',
    parse: (text) => text.trim() || null
  }
];

const ALARM_NAME = 'updateGeoAlarm';
const CHECK_COOLDOWN_MS = 10 * 1000;
const TRACE_TIMEOUT_MS = 5000;
const GEO_TIMEOUT_MS = 8000;

const FALLBACK_LOCATION = {
  latitude: 0.00,
  longitude: 0.00,
  country: '中国 (隐私保护)',
  countryCode: 'CN'
};

let inFlightCheck = null;
let inFlightIsForce = false;

// 注入到页面 MAIN world：可逆覆写 Geolocation 与 Permissions API，支持 watchPosition 更新推送与 clearWatch
const applySpoofToPage = (latitude, longitude) => {
  const STATE_KEY = Symbol.for('__ip_geo_sync_state__');
  let state = window[STATE_KEY];

  const makePosition = () => {
    const coords = {
      latitude: state.latitude,
      longitude: state.longitude,
      accuracy: Math.round((18 + Math.random() * 14) * 10) / 10,
      altitude: null,
      altitudeAccuracy: null,
      heading: null,
      speed: null,
      toJSON() {
        return {
          latitude: this.latitude,
          longitude: this.longitude,
          accuracy: this.accuracy,
          altitude: this.altitude,
          altitudeAccuracy: this.altitudeAccuracy,
          heading: this.heading,
          speed: this.speed
        };
      }
    };
    return {
      coords,
      timestamp: Date.now(),
      toJSON() {
        return { coords: this.coords.toJSON(), timestamp: this.timestamp };
      }
    };
  };

  if (!state) {
    const geo = navigator.geolocation;
    if (!geo) return;

    const perms = navigator.permissions;
    state = {
      active: true,
      latitude,
      longitude,
      nextWatchId: 1,
      watchers: new Map(),
      hadOwnGeoMethods: {
        getCurrentPosition: Object.prototype.hasOwnProperty.call(geo, 'getCurrentPosition'),
        watchPosition: Object.prototype.hasOwnProperty.call(geo, 'watchPosition'),
        clearWatch: Object.prototype.hasOwnProperty.call(geo, 'clearWatch')
      },
      hadOwnPermQuery: Boolean(perms && Object.prototype.hasOwnProperty.call(perms, 'query')),
      origGetCurrentPosition: geo.getCurrentPosition.bind(geo),
      origWatchPosition: geo.watchPosition.bind(geo),
      origClearWatch: geo.clearWatch.bind(geo),
      origPermissionsQuery:
        perms && typeof perms.query === 'function'
          ? perms.query.bind(perms)
          : null
    };
    Object.defineProperty(window, STATE_KEY, {
      value: state,
      configurable: true,
      enumerable: false,
      writable: false
    });
  } else {
    const coordsChanged = state.latitude !== latitude || state.longitude !== longitude;
    state.latitude = latitude;
    state.longitude = longitude;
    state.active = true;

    if (coordsChanged && state.watchers.size > 0) {
      for (const entry of state.watchers.values()) {
        if (typeof entry.successCallback === 'function') {
          queueMicrotask(() => {
            try {
              entry.successCallback(makePosition());
            } catch (_) {}
          });
        }
      }
    }
  }

  if (navigator.geolocation) {
    navigator.geolocation.getCurrentPosition = (successCallback, errorCallback, options) => {
      if (!state.active) {
        return state.origGetCurrentPosition(successCallback, errorCallback, options);
      }
      if (typeof successCallback === 'function') {
        queueMicrotask(() => {
          try {
            successCallback(makePosition());
          } catch (_) {}
        });
      }
    };

    navigator.geolocation.watchPosition = (successCallback, errorCallback, options) => {
      if (!state.active) {
        return state.origWatchPosition(successCallback, errorCallback, options);
      }
      const id = state.nextWatchId++;
      state.watchers.set(id, { successCallback, errorCallback, options });
      if (typeof successCallback === 'function') {
        queueMicrotask(() => {
          try {
            if (state.watchers.has(id)) {
              successCallback(makePosition());
            }
          } catch (_) {}
        });
      }
      return id;
    };

    navigator.geolocation.clearWatch = (id) => {
      if (state.watchers.has(id)) {
        state.watchers.delete(id);
        return;
      }
      return state.origClearWatch(id);
    };
  }

  if (navigator.permissions && state.origPermissionsQuery) {
    navigator.permissions.query = (descriptor) => {
      if (state.active && descriptor && descriptor.name === 'geolocation') {
        return Promise.resolve({
          name: 'geolocation',
          state: 'granted',
          onchange: null,
          addEventListener() {},
          removeEventListener() {},
          dispatchEvent() {
            return false;
          }
        });
      }
      return state.origPermissionsQuery(descriptor);
    };
  }
};

// 暂停伪造时无痕还原页面原生 Geolocation 与 Permissions API
const restorePageGeolocation = () => {
  const STATE_KEY = Symbol.for('__ip_geo_sync_state__');
  const state = window[STATE_KEY];
  if (!state) return;

  state.active = false;
  state.watchers.clear();

  if (navigator.geolocation) {
    if (state.hadOwnGeoMethods && state.hadOwnGeoMethods.getCurrentPosition) {
      navigator.geolocation.getCurrentPosition = state.origGetCurrentPosition;
    } else {
      delete navigator.geolocation.getCurrentPosition;
    }
    if (state.hadOwnGeoMethods && state.hadOwnGeoMethods.watchPosition) {
      navigator.geolocation.watchPosition = state.origWatchPosition;
    } else {
      delete navigator.geolocation.watchPosition;
    }
    if (state.hadOwnGeoMethods && state.hadOwnGeoMethods.clearWatch) {
      navigator.geolocation.clearWatch = state.origClearWatch;
    } else {
      delete navigator.geolocation.clearWatch;
    }
  }
  if (navigator.permissions && state.origPermissionsQuery) {
    if (state.hadOwnPermQuery) {
      navigator.permissions.query = state.origPermissionsQuery;
    } else {
      delete navigator.permissions.query;
    }
  }
};

function isInjectableUrl(url) {
  return typeof url === 'string' && (url.startsWith('http://') || url.startsWith('https://'));
}

async function syncBadge(enabledOverride, locationOverride) {
  const data = await chrome.storage.local.get(['enabled', 'lastLocation']);
  const enabled = typeof enabledOverride === 'boolean' ? enabledOverride : data.enabled !== false;
  const location = locationOverride !== undefined ? locationOverride : data.lastLocation;

  if (!enabled) {
    await chrome.action.setBadgeText({ text: 'OFF' });
    await chrome.action.setBadgeBackgroundColor({ color: '#64748b' });
    if (chrome.action.setBadgeTextColor) {
      await chrome.action.setBadgeTextColor({ color: '#ffffff' });
    }
    await chrome.action.setTitle({ title: 'IP 定位（已暂停 · 使用真实定位）' });
    return;
  }

  const code = location && location.countryCode ? String(location.countryCode).toUpperCase().slice(0, 4) : '';
  await chrome.action.setBadgeText({ text: code });
  if (code) {
    await chrome.action.setBadgeBackgroundColor({
      color: code === 'CN' ? '#0f766e' : '#2563eb'
    });
    if (chrome.action.setBadgeTextColor) {
      await chrome.action.setBadgeTextColor({ color: '#ffffff' });
    }
  }
  const title = location
    ? `IP 定位: ${location.country || code}${location.ip ? ` (${location.ip})` : ''}`
    : 'IP 定位';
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

async function fetchCurrentTraceIp() {
  for (const provider of IP_TRACE_PROVIDERS) {
    try {
      const response = await fetchWithTimeout(provider.url, TRACE_TIMEOUT_MS);
      if (!response.ok) continue;
      const ip = provider.parse(await response.text());
      if (ip) return ip;
    } catch (_) {
      // 尝试下一个轻量 IP 探测源
    }
  }
  return null;
}

async function fetchGeoFromProviders() {
  let lastError = '所有定位服务均不可用';
  for (const provider of GEO_PROVIDERS) {
    try {
      const response = await fetchWithTimeout(provider.url, GEO_TIMEOUT_MS);
      if (!response.ok) {
        lastError = `${provider.name} HTTP ${response.status}`;
        continue;
      }
      const data = await response.json();
      const parsed = provider.parse(data);
      if (parsed) {
        return { ok: true, data: parsed, source: provider.name };
      }
      lastError = `${provider.name} 返回数据无效`;
    } catch (err) {
      lastError = `${provider.name}: ${err.message}`;
    }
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

async function injectScript(tabId, locationOverride, enabledOverride) {
  let enabled = enabledOverride;
  let loc = locationOverride;

  if (typeof enabled !== 'boolean' || !loc) {
    const stored = await chrome.storage.local.get(['enabled', 'lastLocation']);
    if (typeof enabled !== 'boolean') enabled = stored.enabled !== false;
    if (!loc) loc = stored.lastLocation;
  }

  if (!enabled) return;

  if (loc && typeof loc.latitude === 'number' && typeof loc.longitude === 'number') {
    chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: applySpoofToPage,
      args: [loc.latitude, loc.longitude],
      injectImmediately: true,
      world: 'MAIN'
    }).catch(error => console.log(`无法注入到 Tab ${tabId}: ${error.message}`));
  }
}

async function restoreTab(tabId) {
  chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    func: restorePageGeolocation,
    injectImmediately: true,
    world: 'MAIN'
  }).catch(() => {});
}

async function updateAllTabs(locationOverride, enabledOverride) {
  const stored = await chrome.storage.local.get(['enabled', 'lastLocation']);
  const enabled = typeof enabledOverride === 'boolean' ? enabledOverride : stored.enabled !== false;
  const loc = locationOverride || stored.lastLocation;

  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (!tab.id || !isInjectableUrl(tab.url)) continue;
    if (enabled) {
      injectScript(tab.id, loc, true);
    } else {
      restoreTab(tab.id);
    }
  }
}

async function updateGeolocation({ forceUpdate = false, knownTraceIp = null } = {}) {
  try {
    const { lastLocation: oldLocation, enabled } = await chrome.storage.local.get(['lastLocation', 'enabled']);
    const [geoResult, traceIp] = await Promise.all([
      fetchGeoFromProviders(),
      knownTraceIp ? Promise.resolve(knownTraceIp) : fetchCurrentTraceIp()
    ]);

    if (!geoResult.ok) {
      console.warn('地理位置查询失败:', geoResult.error);
      return { ok: false, updated: false, error: geoResult.error };
    }

    const parsed = geoResult.data;
    const isCN = parsed.countryCode === 'CN';
    const locationToSet = isCN
      ? {
          ...FALLBACK_LOCATION,
          ip: parsed.ip || traceIp || '',
          source: geoResult.source
        }
      : {
          ip: parsed.ip || traceIp || '',
          country: parsed.country,
          countryCode: parsed.countryCode,
          latitude: parsed.latitude,
          longitude: parsed.longitude,
          source: geoResult.source
        };

    const storagePatch = {};
    if (traceIp) {
      storagePatch.lastTraceIp = traceIp;
    }

    const locationUnchanged = !forceUpdate
      && oldLocation
      && locationToSet.latitude === oldLocation.latitude
      && locationToSet.longitude === oldLocation.longitude
      && locationToSet.ip === oldLocation.ip
      && locationToSet.countryCode === oldLocation.countryCode;

    if (locationUnchanged) {
      if (Object.keys(storagePatch).length > 0) {
        await chrome.storage.local.set(storagePatch);
      }
      await syncBadge(enabled !== false, oldLocation);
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
    await syncBadge(enabled !== false, savedLocation);
    console.log(`位置已更新为: ${savedLocation.country} (${savedLocation.latitude}, ${savedLocation.longitude}) [${savedLocation.ip}] via ${savedLocation.source}`);

    if (enabled !== false) {
      await updateAllTabs(savedLocation, true);
    }
    return { ok: true, updated: true };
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

      const { lastLocation, lastTraceIp, enabled } = await chrome.storage.local.get(['lastLocation', 'lastTraceIp', 'enabled']);
      if (enabled === false) {
        await syncBadge(false, lastLocation);
        return { ok: true, updated: false };
      }

      if (!lastLocation || !lastLocation.countryCode) {
        return await updateGeolocation({ forceUpdate: true });
      }

      const currentTraceIp = await fetchCurrentTraceIp();
      if (!currentTraceIp) {
        return { ok: false, updated: false, error: '无法检测当前公网 IP' };
      }

      if (lastTraceIp && currentTraceIp === lastTraceIp) {
        await syncBadge(true, lastLocation);
        return { ok: true, updated: false };
      }

      console.log(`检测到 IP 变化 (${reason}): ${lastTraceIp || '无'} -> ${currentTraceIp}`);
      return await updateGeolocation({ forceUpdate: true, knownTraceIp: currentTraceIp });
    } finally {
      inFlightCheck = null;
      inFlightIsForce = false;
    }
  })();

  return inFlightCheck;
}

async function setSpoofingEnabled(enabled) {
  await chrome.storage.local.set({ enabled });
  const { lastLocation } = await chrome.storage.local.get('lastLocation');
  await syncBadge(enabled, lastLocation);
  await updateAllTabs(lastLocation, enabled);
  if (enabled) {
    // 恢复启用后静默检测暂停期间 IP 是否变化
    checkIpAndUpdate('resume', { bypassCooldown: true });
  }
  return { ok: true, enabled };
}

// 页面加载时立即注入，并按节流检测 IP 是否变更
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'loading' && isInjectableUrl(tab.url)) {
    injectScript(tabId);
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
});

chrome.runtime.onInstalled.addListener(async () => {
  chrome.alarms.create(ALARM_NAME, { periodInMinutes: 30 });
  await syncBadge();
  checkIpAndUpdate('installed', { bypassCooldown: true, forceGeo: true });
});

chrome.runtime.onStartup.addListener(async () => {
  chrome.alarms.create(ALARM_NAME, { periodInMinutes: 30 });
  await syncBadge();
  checkIpAndUpdate('startup', { bypassCooldown: true });
});
