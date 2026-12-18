const ipEl = document.getElementById('ip');
const ispEl = document.getElementById('isp');
const ipRow = document.getElementById('ip-row');
const copyPill = document.getElementById('copy-pill');
const countryEl = document.getElementById('country');
const countryCodeEl = document.getElementById('country-code');
const latitudeEl = document.getElementById('latitude');
const longitudeEl = document.getElementById('longitude');
const tzRow = document.getElementById('tz-row');
const timezoneEl = document.getElementById('timezone');
const timezoneToggle = document.getElementById('timezone-toggle');
const updateTimeEl = document.getElementById('updateTime');
const sourcePillEl = document.getElementById('source-pill');
const refreshBtn = document.getElementById('refresh-btn');
const refreshLabel = document.getElementById('refresh-label');
const enableToggle = document.getElementById('enable-toggle');
const toggleWrap = document.getElementById('toggle-wrap');
const toggleText = document.getElementById('toggle-text');
const mapCard = document.getElementById('map-card');
const mapStatusText = document.getElementById('map-status-text');

const webrtcCard = document.getElementById('webrtc-card');
const webrtcExpandBtn = document.getElementById('webrtc-expand-btn');
const webrtcSubtext = document.getElementById('webrtc-subtext');
const webrtcToggle = document.getElementById('webrtc-toggle');
const webrtcWarning = document.getElementById('webrtc-warning');
const webrtcPolicySelect = document.getElementById('webrtc-policy');
const webrtcBlockSupport = document.getElementById('webrtc-block-support');
const webrtcBlockMedia = document.getElementById('webrtc-block-media');
const webrtcBlockAdditional = document.getElementById('webrtc-block-additional');
const webrtcTestBtn = document.getElementById('webrtc-test-btn');

const prefsCard = document.getElementById('prefs-card');
const prefsExpandBtn = document.getElementById('prefs-expand-btn');
const cnModePill = document.getElementById('cn-mode-pill');
const cnModeSelect = document.getElementById('cn-mode-select');
const shortcutsBtn = document.getElementById('shortcuts-btn');

const DEFAULT_WEBRTC_CONFIG = {
  enabled: true,
  policy: 'disable_non_proxied_udp',
  blockSupport: true,
  blockMediaDevices: false,
  blockAdditional: false
};

const WEBRTC_POLICY_LABELS = {
  disable_non_proxied_udp: '禁用非代理 UDP',
  default_public_interface_only: '仅默认公网接口',
  default_public_and_private_interfaces: '公网与内网接口',
  default: '已关闭保护'
};

const CN_MODE_LABELS = {
  privacy: 'CN: 隐私坐标',
  pause: 'CN: 自动暂停',
  ip: 'CN: IP 坐标'
};

let map = null;
let marker = null;
let currentIp = '';
let lastMapKey = '';
let copyTimer = null;
let refreshFeedbackTimer = null;

function formatCompactTime(locationData) {
  const ts = typeof locationData.updatedAt === 'number' ? locationData.updatedAt : null;
  const parsed = ts !== null ? new Date(ts) : (locationData.updateTime ? new Date(locationData.updateTime) : null);
  if (!parsed || Number.isNaN(parsed.getTime())) {
    const fallback = locationData.updateTime || 'N/A';
    return { compact: fallback, full: fallback };
  }
  const pad = (n) => String(n).padStart(2, '0');
  const compact = `${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())} ${pad(parsed.getHours())}:${pad(parsed.getMinutes())}:${pad(parsed.getSeconds())}`;
  return { compact, full: parsed.toLocaleString() };
}

function formatUtcOffset(timeZone) {
  if (!timeZone) return '';
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      timeZoneName: 'shortOffset'
    }).formatToParts(new Date());
    const offsetPart = parts.find((p) => p.type === 'timeZoneName');
    return offsetPart ? offsetPart.value.replace('GMT', 'UTC') : '';
  } catch (_) {
    return '';
  }
}

function formatPlaceLabel(locationData) {
  if (!locationData) return { short: '暂无数据', full: '' };
  const country = locationData.country || 'N/A';
  const city = locationData.city || '';
  const region = locationData.region || '';
  const short = city && city !== country ? `${country} · ${city}` : country;
  const fullParts = [country, region, city].filter((v, idx, arr) => v && arr.indexOf(v) === idx);
  return { short, full: fullParts.join(' · ') };
}

const mapToggle = document.getElementById('map-toggle');
const mapLabel = document.getElementById('map-label');
const mapContainer = document.getElementById('map');
let mapLocation = null;
let leafletReady;
let loadingMap = false;

function loadLeaflet() {
  if (leafletReady) return leafletReady;
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = 'leaflet.css';
  const script = document.createElement('script');
  script.src = 'leaflet.js';
  leafletReady = Promise.all([css, script].map(element => new Promise((resolve, reject) => {
    element.onload = resolve;
    element.onerror = reject;
    // 基础样式排在弹窗自定义样式之前。
    document.head.insertBefore(element, document.querySelector('style'));
  }))).catch(error => {
    css.remove();
    script.remove();
    leafletReady = null;
    throw error;
  });
  return leafletReady;
}

function closeMap() {
  map?.remove();
  map = marker = null;
  lastMapKey = '';
  mapContainer.hidden = true;
  mapToggle.setAttribute('aria-expanded', 'false');
  mapLabel.textContent = '查看地图';
}

mapToggle.addEventListener('click', async () => {
  if (map) return closeMap();
  loadingMap = true;
  mapToggle.disabled = true;
  mapLabel.textContent = '加载中…';
  try {
    await loadLeaflet();
    if (!mapLocation) return closeMap();
    mapContainer.hidden = false;
    initMap(mapLocation);
    updateMap(mapLocation);
    mapToggle.setAttribute('aria-expanded', 'true');
    mapLabel.textContent = '收起地图';
  } catch {
    closeMap();
    mapLabel.textContent = '重试加载地图';
  } finally {
    loadingMap = false;
    mapToggle.disabled = !mapLocation;
  }
});

function initMap(initialLocation) {
  if (map) return;

  delete L.Icon.Default.prototype._getIconUrl;
  L.Icon.Default.mergeOptions({
    iconRetinaUrl: chrome.runtime.getURL('images/marker-icon-2x.png'),
    iconUrl: chrome.runtime.getURL('images/marker-icon.png'),
    shadowUrl: chrome.runtime.getURL('images/marker-shadow.png')
  });

  const initialCenter = [initialLocation.latitude, initialLocation.longitude];
  const initialZoom = initialLocation.latitude === 0 && initialLocation.longitude === 0 ? 2 : 13;

  map = L.map('map', { zoomControl: true }).setView(initialCenter, initialZoom, { animate: false });
  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 19,
    attribution: 'Tiles &copy; Esri'
  }).addTo(map);
  marker = L.marker(initialCenter).addTo(map);
}

function updateMap(locationData) {
  if (!locationData) return;
  if (typeof locationData.latitude !== 'number' || typeof locationData.longitude !== 'number') return;

  if (!map || !marker) return;

  const place = formatPlaceLabel(locationData);
  const mapKey = `${locationData.latitude},${locationData.longitude},${place.short}`;
  if (mapKey === lastMapKey) return;
  lastMapKey = mapKey;

  const isPrivacyFallback = locationData.latitude === 0 && locationData.longitude === 0;
  const latLng = [locationData.latitude, locationData.longitude];
  map.setView(latLng, isPrivacyFallback ? 2 : 13, { animate: false });
  map.panBy([0, isPrivacyFallback ? -24 : -32], { animate: false });
  marker.setLatLng(latLng);
  marker.setOpacity(1);

  const popupEl = document.createElement('div');
  const titleEl = document.createElement('b');
  titleEl.textContent = place.short;
  popupEl.appendChild(titleEl);
  popupEl.appendChild(document.createElement('br'));
  popupEl.appendChild(document.createTextNode(`纬度: ${locationData.latitude}`));
  popupEl.appendChild(document.createElement('br'));
  popupEl.appendChild(document.createTextNode(`经度: ${locationData.longitude}`));

  marker.bindPopup(popupEl, { autoPan: false }).openPopup();
}

function updateEnabledUI(enabled, pausedByCn = false) {
  enableToggle.checked = enabled;
  toggleWrap.classList.toggle('active', enabled);
  toggleText.textContent = enabled ? '已启用' : '已暂停';
  mapCard.classList.toggle('paused', !enabled || pausedByCn);
  if (!enabled) {
    mapStatusText.textContent = '已暂停 · 使用真实定位';
  } else if (pausedByCn) {
    mapStatusText.textContent = '国内 IP · 使用真实定位';
  } else {
    mapStatusText.textContent = 'IP变化自动同步';
  }
}

function updateTimezoneUI(locationData, timezoneEnabled, pausedByCn) {
  timezoneToggle.checked = timezoneEnabled;
  const active = timezoneEnabled && !pausedByCn;
  tzRow.classList.toggle('disabled', !active);

  const tz = locationData && locationData.timezone ? locationData.timezone : '';
  if (!timezoneEnabled) {
    timezoneEl.textContent = tz ? `${tz}（已关闭）` : '已关闭';
    timezoneEl.title = tz ? `${tz}（当前已关闭时区同步）` : '已关闭时区同步';
    return;
  }
  if (pausedByCn) {
    timezoneEl.textContent = tz ? `${tz}（国内暂停）` : '国内自动暂停';
    timezoneEl.title = '当前为国内 IP 且策略为自动暂停，使用系统真实时区';
    return;
  }
  if (!tz) {
    timezoneEl.textContent = '暂无数据';
    timezoneEl.title = '';
    return;
  }
  const offset = formatUtcOffset(tz);
  timezoneEl.textContent = offset ? `${tz} (${offset})` : tz;
  timezoneEl.title = offset ? `${tz} (${offset})` : tz;
}

function updateCnModeUI(rawMode) {
  const mode = rawMode === 'pause' || rawMode === 'ip' ? rawMode : 'privacy';
  cnModeSelect.value = mode;
  cnModePill.textContent = CN_MODE_LABELS[mode] || CN_MODE_LABELS.privacy;
}

function updateUI(locationData, enabled = true, timezoneEnabled = true, cnMode = 'privacy') {
  const normalizedCnMode = cnMode === 'pause' || cnMode === 'ip' ? cnMode : 'privacy';
  const isCN = Boolean(locationData && String(locationData.countryCode || '').toUpperCase() === 'CN');
  const pausedByCn = isCN && normalizedCnMode === 'pause';

  updateEnabledUI(enabled, pausedByCn);
  updateTimezoneUI(locationData, timezoneEnabled, pausedByCn);
  updateCnModeUI(normalizedCnMode);

  mapLocation = Number.isFinite(locationData?.latitude) && Number.isFinite(locationData?.longitude)
    ? locationData : null;
  if (!mapLocation) closeMap();
  mapToggle.disabled = !mapLocation || loadingMap;
  if (!locationData) {
    currentIp = '';
    [ipEl, countryEl, latitudeEl, longitudeEl, updateTimeEl].forEach((el) => {
      el.textContent = '暂无数据';
    });
    ispEl.textContent = '';
    ispEl.classList.remove('visible');
    countryCodeEl.textContent = '';
    countryCodeEl.classList.remove('visible');
    sourcePillEl.textContent = '';
    sourcePillEl.classList.remove('visible');
    copyPill.style.display = 'none';
    return;
  }

  currentIp = locationData.ip || '';
  ipEl.textContent = currentIp || 'N/A';
  ipEl.title = currentIp || '';
  copyPill.style.display = currentIp ? 'inline-flex' : 'none';

  const isp = locationData.isp || '';
  ispEl.textContent = isp;
  ispEl.title = isp;
  ispEl.classList.toggle('visible', Boolean(isp));

  const place = formatPlaceLabel(locationData);
  countryEl.textContent = place.short;
  countryEl.title = place.full;

  const code = locationData.countryCode ? String(locationData.countryCode).toUpperCase() : '';
  countryCodeEl.textContent = code;
  countryCodeEl.classList.toggle('visible', Boolean(code));

  latitudeEl.textContent = typeof locationData.latitude === 'number' ? locationData.latitude : 'N/A';
  longitudeEl.textContent = typeof locationData.longitude === 'number' ? locationData.longitude : 'N/A';

  const formattedTime = formatCompactTime(locationData);
  updateTimeEl.textContent = formattedTime.compact;
  updateTimeEl.title = formattedTime.full;

  const source = locationData.source || '';
  sourcePillEl.textContent = source;
  sourcePillEl.classList.toggle('visible', Boolean(source));

  updateMap(locationData);
}

function normalizeWebRtcConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const validPolicies = ['disable_non_proxied_udp', 'default_public_interface_only', 'default_public_and_private_interfaces'];
  return {
    enabled: typeof src.enabled === 'boolean' ? src.enabled : DEFAULT_WEBRTC_CONFIG.enabled,
    policy: validPolicies.includes(src.policy) ? src.policy : DEFAULT_WEBRTC_CONFIG.policy,
    blockSupport: typeof src.blockSupport === 'boolean' ? src.blockSupport : DEFAULT_WEBRTC_CONFIG.blockSupport,
    blockMediaDevices: typeof src.blockMediaDevices === 'boolean' ? src.blockMediaDevices : DEFAULT_WEBRTC_CONFIG.blockMediaDevices,
    blockAdditional: typeof src.blockAdditional === 'boolean' ? src.blockAdditional : DEFAULT_WEBRTC_CONFIG.blockAdditional
  };
}

function updateWebRtcUI(rawConfig, privacyStatus) {
  const config = normalizeWebRtcConfig(rawConfig);
  webrtcToggle.checked = config.enabled;
  webrtcCard.classList.toggle('disabled', !config.enabled);

  const displayPolicy = config.enabled ? config.policy : 'default';
  webrtcPolicySelect.value = displayPolicy;
  webrtcBlockSupport.checked = config.blockSupport;
  webrtcBlockMedia.checked = config.blockMediaDevices;
  webrtcBlockAdditional.checked = config.blockAdditional;

  if (!config.enabled) {
    webrtcSubtext.textContent = '已关闭 · 使用浏览器默认';
  } else {
    const policyLabel = WEBRTC_POLICY_LABELS[config.policy] || config.policy;
    const blockedCount = [config.blockSupport, config.blockMediaDevices, config.blockAdditional].filter(Boolean).length;
    webrtcSubtext.textContent = blockedCount > 0 ? `${policyLabel} · ${blockedCount} 项拦截` : policyLabel;
  }

  if (privacyStatus) {
    let warningMsg = '';
    if (privacyStatus.levelOfControl === 'controlled_by_other_extensions') {
      warningMsg = '浏览器 WebRTC 策略正被其他扩展接管，请先关闭冲突扩展（如独立版 WebRTC Control）。';
    } else if (privacyStatus.levelOfControl === 'not_controllable') {
      warningMsg = '当前浏览器策略不可修改（可能受企业策略限制），仅页面 API 拦截可用。';
    }
    webrtcWarning.textContent = warningMsg;
    webrtcWarning.classList.toggle('visible', Boolean(warningMsg));
  }
}

function fetchWebRtcStatus() {
  chrome.runtime.sendMessage({ action: 'getWebRtcStatus' }, (response) => {
    if (chrome.runtime.lastError || !response || response.status !== 'ok') return;
    updateWebRtcUI(response.config, response.privacyStatus);
  });
}

function sendWebRtcPatch(patch) {
  chrome.runtime.sendMessage({ action: 'updateWebRtcConfig', patch }, (response) => {
    if (chrome.runtime.lastError || !response || response.status !== 'ok') {
      displayState();
      return;
    }
    updateWebRtcUI(response.config, response.privacyStatus);
  });
}

function displayState() {
  chrome.storage.local.get(
    ['lastLocation', 'enabled', 'timezoneEnabled', 'cnMode', 'webrtcConfig'],
    ({ lastLocation, enabled, timezoneEnabled, cnMode, webrtcConfig }) => {
      updateUI(lastLocation, enabled !== false, timezoneEnabled !== false, cnMode || 'privacy');
      updateWebRtcUI(webrtcConfig);
    }
  );
}

function showRefreshFeedback(type, label, durationMs) {
  clearTimeout(refreshFeedbackTimer);
  refreshBtn.classList.remove('error', 'success');
  refreshBtn.classList.add(type);
  refreshLabel.textContent = label;
  refreshFeedbackTimer = setTimeout(() => {
    refreshBtn.classList.remove('error', 'success');
    refreshLabel.textContent = '立即刷新';
  }, durationMs);
}

ipRow.addEventListener('click', async () => {
  if (!currentIp) return;
  try {
    await navigator.clipboard.writeText(currentIp);
    copyPill.textContent = '已复制';
    copyPill.classList.add('copied');
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copyPill.textContent = '复制';
      copyPill.classList.remove('copied');
    }, 1500);
  } catch (err) {
    console.warn('复制 IP 失败:', err);
  }
});

enableToggle.addEventListener('change', () => {
  const nextEnabled = enableToggle.checked;
  chrome.runtime.sendMessage({ action: 'setEnabled', enabled: nextEnabled }, () => {
    void chrome.runtime.lastError;
    displayState();
  });
});

timezoneToggle.addEventListener('change', () => {
  const nextEnabled = timezoneToggle.checked;
  chrome.runtime.sendMessage({ action: 'setTimezoneEnabled', enabled: nextEnabled }, () => {
    void chrome.runtime.lastError;
    displayState();
  });
});

webrtcExpandBtn.addEventListener('click', () => {
  const expanded = webrtcCard.classList.toggle('expanded');
  webrtcExpandBtn.setAttribute('aria-expanded', String(expanded));
});

webrtcToggle.addEventListener('change', () => {
  sendWebRtcPatch({ enabled: webrtcToggle.checked });
});

webrtcPolicySelect.addEventListener('change', () => {
  sendWebRtcPatch({ policy: webrtcPolicySelect.value });
});

webrtcBlockSupport.addEventListener('change', () => {
  sendWebRtcPatch({ blockSupport: webrtcBlockSupport.checked });
});

webrtcBlockMedia.addEventListener('change', () => {
  sendWebRtcPatch({ blockMediaDevices: webrtcBlockMedia.checked });
});

webrtcBlockAdditional.addEventListener('change', () => {
  sendWebRtcPatch({ blockAdditional: webrtcBlockAdditional.checked });
});

webrtcTestBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ action: 'openWebRtcTest' }, () => {
    void chrome.runtime.lastError;
  });
});

prefsExpandBtn.addEventListener('click', () => {
  const expanded = prefsCard.classList.toggle('expanded');
  prefsExpandBtn.setAttribute('aria-expanded', String(expanded));
});

cnModeSelect.addEventListener('change', () => {
  const nextMode = cnModeSelect.value;
  updateCnModeUI(nextMode);
  chrome.runtime.sendMessage({ action: 'setCnMode', cnMode: nextMode }, () => {
    void chrome.runtime.lastError;
    displayState();
  });
});

shortcutsBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ action: 'openShortcuts' }, () => {
    void chrome.runtime.lastError;
  });
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') return;
  if (
    changes.lastLocation ||
    changes.enabled ||
    changes.timezoneEnabled ||
    changes.cnMode ||
    changes.webrtcConfig
  ) {
    displayState();
  }
});

refreshBtn.addEventListener('click', () => {
  clearTimeout(refreshFeedbackTimer);
  refreshBtn.classList.remove('error', 'success');
  refreshBtn.disabled = true;
  refreshBtn.classList.add('loading');
  refreshLabel.textContent = '刷新中...';

  chrome.runtime.sendMessage({ action: 'manualUpdate' }, (response) => {
    refreshBtn.disabled = false;
    refreshBtn.classList.remove('loading');

    if (chrome.runtime.lastError || !response || response.status !== 'ok') {
      const seconds = Math.ceil((response?.retryAt - Date.now()) / 1000);
      showRefreshFeedback('error', seconds > 0 ? `${seconds} 秒后重试` : '刷新失败，请重试', 2400);
      return;
    }

    displayState();
    showRefreshFeedback('success', response.updated ? '位置已更新 ✓' : '已是最新 ✓', 1600);
  });
});

document.addEventListener('DOMContentLoaded', () => {
  displayState();
  fetchWebRtcStatus();
  chrome.runtime.sendMessage({ action: 'checkUpdate' }, (response) => {
    if (chrome.runtime.lastError) return;
    if (response && response.updated) {
      displayState();
    }
  });
});
