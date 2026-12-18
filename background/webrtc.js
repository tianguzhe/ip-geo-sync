import { syncBadge } from './badge.js';
import { normalizeWebRtcConfig, VALID_WEBRTC_POLICIES } from './settings.js';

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

let webrtcSyncQueue = Promise.resolve();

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

export function syncWebRtcProtection(configOverride) {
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

export async function updateWebRtcConfig(patch = {}) {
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

export async function getWebRtcStatus() {
  const stored = await chrome.storage.local.get('webrtcConfig');
  const config = normalizeWebRtcConfig(stored.webrtcConfig);
  const privacyStatus = await getWebRtcPrivacyStatus();
  return { ok: true, config, privacyStatus };
}
