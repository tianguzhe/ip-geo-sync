import { normalizeCnMode, normalizeWebRtcConfig } from './settings.js';

export async function syncBadge({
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
