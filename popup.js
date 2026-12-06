const ipEl = document.getElementById('ip');
const ipRow = document.getElementById('ip-row');
const copyPill = document.getElementById('copy-pill');
const countryEl = document.getElementById('country');
const countryCodeEl = document.getElementById('country-code');
const latitudeEl = document.getElementById('latitude');
const longitudeEl = document.getElementById('longitude');
const updateTimeEl = document.getElementById('updateTime');
const sourcePillEl = document.getElementById('source-pill');
const refreshBtn = document.getElementById('refresh-btn');
const refreshLabel = document.getElementById('refresh-label');
const enableToggle = document.getElementById('enable-toggle');
const toggleWrap = document.getElementById('toggle-wrap');
const toggleText = document.getElementById('toggle-text');
const mapCard = document.getElementById('map-card');
const mapStatusText = document.getElementById('map-status-text');

let map = null;
let marker = null;
let currentIp = '';
let lastMapKey = '';
let copyTimer = null;
let errorTimer = null;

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

function initMap() {
  delete L.Icon.Default.prototype._getIconUrl;
  L.Icon.Default.mergeOptions({
    iconRetinaUrl: chrome.runtime.getURL('images/marker-icon-2x.png'),
    iconUrl: chrome.runtime.getURL('images/marker-icon.png'),
    shadowUrl: chrome.runtime.getURL('images/marker-shadow.png')
  });

  map = L.map('map', { zoomControl: true }).setView([20, 0], 2);
  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 19,
    attribution: 'Tiles &copy; Esri'
  }).addTo(map);
  marker = L.marker([0, 0], { opacity: 0 }).addTo(map);
}

function updateMap(locationData) {
  if (!map || !marker || !locationData) return;
  if (typeof locationData.latitude !== 'number' || typeof locationData.longitude !== 'number') return;

  const mapKey = `${locationData.latitude},${locationData.longitude},${locationData.country || ''}`;
  if (mapKey === lastMapKey) return;
  lastMapKey = mapKey;

  const isPrivacyFallback = locationData.latitude === 0 && locationData.longitude === 0;
  const latLng = [locationData.latitude, locationData.longitude];
  map.setView(latLng, isPrivacyFallback ? 2 : 13, { animate: false });
  map.panBy([0, isPrivacyFallback ? -28 : -36], { animate: false });
  marker.setLatLng(latLng);
  marker.setOpacity(1);

  const popupEl = document.createElement('div');
  const titleEl = document.createElement('b');
  titleEl.textContent = locationData.country || 'N/A';
  popupEl.appendChild(titleEl);
  popupEl.appendChild(document.createElement('br'));
  popupEl.appendChild(document.createTextNode(`纬度: ${locationData.latitude}`));
  popupEl.appendChild(document.createElement('br'));
  popupEl.appendChild(document.createTextNode(`经度: ${locationData.longitude}`));

  marker.bindPopup(popupEl, { autoPan: false }).openPopup();
}

function updateEnabledUI(enabled) {
  enableToggle.checked = enabled;
  toggleWrap.classList.toggle('active', enabled);
  toggleText.textContent = enabled ? '已启用' : '已暂停';
  mapCard.classList.toggle('paused', !enabled);
  mapStatusText.textContent = enabled ? 'IP变化自动同步' : '已暂停 · 使用真实定位';
}

function updateUI(locationData, enabled = true) {
  updateEnabledUI(enabled);

  if (!locationData) {
    currentIp = '';
    [ipEl, countryEl, latitudeEl, longitudeEl, updateTimeEl].forEach(el => {
      el.textContent = '暂无数据';
    });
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

  countryEl.textContent = locationData.country || 'N/A';
  countryEl.title = locationData.country || '';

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

function displayState() {
  chrome.storage.local.get(['lastLocation', 'enabled'], ({ lastLocation, enabled }) => {
    updateUI(lastLocation, enabled !== false);
  });
}

function showRefreshError() {
  clearTimeout(errorTimer);
  refreshBtn.classList.add('error');
  refreshLabel.textContent = '刷新失败，请重试';
  errorTimer = setTimeout(() => {
    refreshBtn.classList.remove('error');
    refreshLabel.textContent = '立即刷新';
  }, 2400);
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
  updateEnabledUI(nextEnabled);
  chrome.runtime.sendMessage({ action: 'setEnabled', enabled: nextEnabled }, () => {
    void chrome.runtime.lastError;
  });
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') return;
  if (changes.lastLocation || changes.enabled) {
    displayState();
  }
});

refreshBtn.addEventListener('click', () => {
  clearTimeout(errorTimer);
  refreshBtn.classList.remove('error');
  refreshBtn.disabled = true;
  refreshBtn.classList.add('loading');
  refreshLabel.textContent = '刷新中...';

  chrome.runtime.sendMessage({ action: 'manualUpdate' }, (response) => {
    refreshBtn.disabled = false;
    refreshBtn.classList.remove('loading');

    if (chrome.runtime.lastError || !response || response.status !== 'ok') {
      showRefreshError();
      return;
    }

    refreshLabel.textContent = '立即刷新';
    displayState();
  });
});

document.addEventListener('DOMContentLoaded', () => {
  initMap();
  displayState();
  chrome.runtime.sendMessage({ action: 'checkUpdate' }, (response) => {
    if (chrome.runtime.lastError) return;
    if (response && response.updated) {
      displayState();
    }
  });
});
