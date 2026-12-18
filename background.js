import { normalizeWebRtcConfig, DEFAULT_CN_MODE, VALID_CN_MODES } from './background/settings.js';
import { syncWebRtcProtection, updateWebRtcConfig, getWebRtcStatus } from './background/webrtc.js';
import { applySpoofToTab, isInjectableUrl, syncPageSpoofContentScripts } from './background/pages.js';
import { checkIpAndUpdate, setSpoofingEnabled, setTimezoneEnabled, setCnMode } from './background/location.js';

const ALARM_NAME = 'updateGeoAlarm';

const WEBRTC_TEST_URL = 'https://browserleaks.com/webrtc';
const WEBRTC_CONTEXT_MENU_ID = 'test-webrtc-leak';
const SHORTCUTS_URL = 'chrome://extensions/shortcuts';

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
