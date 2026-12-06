const ipEl = document.getElementById('ip');
const ipRow = document.getElementById('ip-row');
const copyPill = document.getElementById('copy-pill');
const countryEl = document.getElementById('country');
const latitudeEl = document.getElementById('latitude');
const longitudeEl = document.getElementById('longitude');
const updateTimeEl = document.getElementById('updateTime');
const refreshBtn = document.getElementById('refresh-btn');
const refreshLabel = document.getElementById('refresh-label');
const mapFrame = document.getElementById('map-frame');

let currentIp = '';
let copyTimer = null;

function updateUI(locationData) {
  if (!locationData) {
    currentIp = '';
    [ipEl, countryEl, latitudeEl, longitudeEl, updateTimeEl].forEach(el => {
      el.textContent = '暂无数据';
    });
    copyPill.style.display = 'none';
    return;
  }

  currentIp = locationData.ip || '';
  ipEl.textContent = currentIp || 'N/A';
  copyPill.style.display = currentIp ? 'inline-flex' : 'none';
  countryEl.textContent = locationData.country || 'N/A';
  latitudeEl.textContent = typeof locationData.latitude === 'number' ? locationData.latitude : 'N/A';
  longitudeEl.textContent = typeof locationData.longitude === 'number' ? locationData.longitude : 'N/A';
  updateTimeEl.textContent = locationData.updateTime || 'N/A';

  const payload = {
    location: locationData,
    iconUrls: {
      iconUrl: chrome.runtime.getURL('images/marker-icon.png'),
      iconRetinaUrl: chrome.runtime.getURL('images/marker-icon-2x.png'),
      shadowUrl: chrome.runtime.getURL('images/marker-shadow.png')
    }
  };

  mapFrame.onload = () => {
    mapFrame.contentWindow.postMessage(payload, '*');
  };

  if (mapFrame.contentWindow) {
    mapFrame.contentWindow.postMessage(payload, '*');
  }
}

function displayLocation() {
  chrome.storage.local.get('lastLocation', ({ lastLocation }) => {
    updateUI(lastLocation);
  });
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

refreshBtn.addEventListener('click', () => {
  refreshBtn.disabled = true;
  refreshBtn.classList.add('loading');
  refreshLabel.textContent = '刷新中...';

  chrome.runtime.sendMessage({ action: 'manualUpdate' }, (response) => {
    if (response && response.status === 'ok') {
      displayLocation();
    }
    refreshBtn.disabled = false;
    refreshBtn.classList.remove('loading');
    refreshLabel.textContent = '立即刷新';
  });
});

document.addEventListener('DOMContentLoaded', () => {
  displayLocation();
  chrome.runtime.sendMessage({ action: 'checkUpdate' }, (response) => {
    if (chrome.runtime.lastError) return;
    if (response && response.updated) {
      displayLocation();
    }
  });
});
