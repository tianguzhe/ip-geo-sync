const GEO_API_URL = 'https://ipwho.is/';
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
const FETCH_TIMEOUT_MS = 5000;
const FALLBACK_LOCATION = {
  latitude: 0.00,
  longitude: 0.00,
  country: '中国 (隐私保护)'
};

let inFlightCheck = null;

const spooferFunction = (latitude, longitude) => {
  navigator.geolocation.getCurrentPosition = (successCallback, errorCallback, options) => {
    successCallback({
      coords: {
        latitude: latitude,
        longitude: longitude,
        accuracy: 20 + Math.random() * 10,
        altitude: null, altitudeAccuracy: null, heading: null, speed: null
      },
      timestamp: Date.now()
    });
  };
  navigator.geolocation.watchPosition = (successCallback, errorCallback, options) => {
    navigator.geolocation.getCurrentPosition(successCallback, errorCallback, options);
    return Math.floor(Math.random() * 10000);
  };
};

function isInjectableUrl(url) {
  return typeof url === 'string' && (url.startsWith('http://') || url.startsWith('https://'));
}

async function fetchWithTimeout(url, timeoutMs = FETCH_TIMEOUT_MS) {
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
      const response = await fetchWithTimeout(provider.url);
      if (!response.ok) continue;
      const ip = provider.parse(await response.text());
      if (ip) return ip;
    } catch (_) {
      // 尝试下一个轻量 IP 探测源
    }
  }
  return null;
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

async function injectScript(tabId) {
  const { lastLocation } = await chrome.storage.local.get('lastLocation');
  if (lastLocation && typeof lastLocation.latitude === 'number' && typeof lastLocation.longitude === 'number') {
    chrome.scripting.executeScript({
      target: { tabId: tabId, allFrames: true },
      func: spooferFunction,
      args: [lastLocation.latitude, lastLocation.longitude],
      injectImmediately: true,
      world: 'MAIN'
    }).catch(error => console.log(`无法注入到 Tab ${tabId}: ${error.message}`));
  }
}

async function updateAllTabs() {
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (tab.id && isInjectableUrl(tab.url)) {
      injectScript(tab.id);
    }
  }
}

async function updateGeolocation({ forceUpdate = false, knownTraceIp = null } = {}) {
  try {
    const { lastLocation: oldLocation } = await chrome.storage.local.get('lastLocation');
    const [response, traceIp] = await Promise.all([
      fetchWithTimeout(GEO_API_URL, 8000),
      knownTraceIp ? Promise.resolve(knownTraceIp) : fetchCurrentTraceIp()
    ]);

    if (!response.ok) return false;

    const data = await response.json();
    if (!data.success) {
      console.warn('ipwho.is 返回失败:', data.message || data);
      return false;
    }

    let locationToSet;

    if (data.country_code === 'CN') {
      locationToSet = { ...FALLBACK_LOCATION, ip: data.ip || traceIp || '' };
    } else if (typeof data.latitude === 'number' && typeof data.longitude === 'number') {
      locationToSet = {
        ip: data.ip || traceIp || '',
        latitude: data.latitude,
        longitude: data.longitude,
        country: data.country || 'Unknown'
      };
    } else {
      return false;
    }

    const storagePatch = {};
    if (traceIp) {
      storagePatch.lastTraceIp = traceIp;
    }

    const locationUnchanged = !forceUpdate
      && oldLocation
      && locationToSet.latitude === oldLocation.latitude
      && locationToSet.longitude === oldLocation.longitude
      && locationToSet.ip === oldLocation.ip;

    if (locationUnchanged) {
      if (Object.keys(storagePatch).length > 0) {
        await chrome.storage.local.set(storagePatch);
      }
      return false;
    }

    storagePatch.lastLocation = {
      ...locationToSet,
      updateTime: new Date().toLocaleString()
    };

    await chrome.storage.local.set(storagePatch);
    console.log(`位置已更新为: ${locationToSet.country} (${locationToSet.latitude}, ${locationToSet.longitude}) [${locationToSet.ip}]。正在更新所有标签页...`);
    await updateAllTabs();
    return true;
  } catch (error) {
    console.error('后台更新地理位置失败:', error);
    return false;
  }
}

async function checkIpAndUpdate(reason = 'event', { bypassCooldown = false, forceGeo = false } = {}) {
  if (inFlightCheck) {
    return inFlightCheck;
  }

  inFlightCheck = (async () => {
    try {
      const now = Date.now();
      if (!bypassCooldown && !forceGeo) {
        const lastCheckAt = await getLastCheckAt();
        if (now - lastCheckAt < CHECK_COOLDOWN_MS) {
          return false;
        }
      }
      await setLastCheckAt(now);

      if (forceGeo) {
        return await updateGeolocation({ forceUpdate: true });
      }

      const { lastLocation, lastTraceIp } = await chrome.storage.local.get(['lastLocation', 'lastTraceIp']);
      if (!lastLocation) {
        return await updateGeolocation({ forceUpdate: true });
      }

      const currentTraceIp = await fetchCurrentTraceIp();
      if (!currentTraceIp) {
        return false;
      }

      if (lastTraceIp && currentTraceIp === lastTraceIp) {
        return false;
      }

      console.log(`检测到 IP 变化 (${reason}): ${lastTraceIp || '无'} -> ${currentTraceIp}`);
      return await updateGeolocation({ forceUpdate: true, knownTraceIp: currentTraceIp });
    } finally {
      inFlightCheck = null;
    }
  })();

  return inFlightCheck;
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

// 低频 30 分钟兜底检查（同样先比对轻量 IP，未变化不耗 geo 额度）
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) {
    checkIpAndUpdate('alarm', { bypassCooldown: true });
  }
});

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'manualUpdate') {
    (async () => {
      const updated = await checkIpAndUpdate('manual', { bypassCooldown: true, forceGeo: true });
      sendResponse({ status: 'ok', updated });
    })();
    return true;
  }
  if (request.action === 'checkUpdate') {
    (async () => {
      const updated = await checkIpAndUpdate('popup', { bypassCooldown: true });
      sendResponse({ status: 'ok', updated });
    })();
    return true;
  }
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create(ALARM_NAME, { periodInMinutes: 30 });
  checkIpAndUpdate('installed', { bypassCooldown: true, forceGeo: true });
});

chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create(ALARM_NAME, { periodInMinutes: 30 });
  checkIpAndUpdate('startup', { bypassCooldown: true });
});
