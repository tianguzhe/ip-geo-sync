import { normalizeCnMode } from './settings.js';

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

let pageSpoofScriptQueue = Promise.resolve();

// 注入到 MAIN world 推送最新定位与时区配置（由 content/page_spoof.js 接收执行）
const pushSpoofConfigToPage = (payload) => {
  const state = window[Symbol.for('__ip_geo_sync_state__')];
  if (state && typeof state.applyConfig === 'function') {
    state.applyConfig(payload);
  }
};

export function isInjectableUrl(url) {
  return typeof url === 'string' && (url.startsWith('http://') || url.startsWith('https://'));
}

export function computePageSpoofPayload({ enabled, timezoneEnabled, cnMode, lastLocation }) {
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

export function syncPageSpoofContentScripts(enabledOverride, timezoneEnabledOverride) {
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

export async function applySpoofToTab(tabId, payloadOverride, { skipIfInactive = false } = {}) {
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

export async function updateAllTabs(stateOverride) {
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
