import { normalizeCnMode, FALLBACK_LOCATION } from './settings.js';
import { syncBadge } from './badge.js';
import { computePageSpoofPayload, syncPageSpoofContentScripts, updateAllTabs } from './pages.js';
import { fetchCurrentTrace, fetchGeoFromProviders } from './providers.js';

const CHECK_COOLDOWN_MS = 10 * 1000;

let inFlightCheck = null;
let inFlightPriority = 0;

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

async function updateGeolocation(knownTrace = null) {
  try {
    const [geoResult, trace] = await Promise.all([
      fetchGeoFromProviders(),
      knownTrace ? Promise.resolve(knownTrace) : fetchCurrentTrace()
    ]);

    if (!geoResult.ok) {
      return { ok: false, updated: false, error: geoResult.error, retryAt: geoResult.retryAt };
    }

    // 网络请求期间用户可能已切换定位、时区或国内 IP 策略。
    const {
      lastLocation: oldLocation,
      enabled,
      timezoneEnabled,
      cnMode
    } = await chrome.storage.local.get(['lastLocation', 'enabled', 'timezoneEnabled', 'cnMode']);
    const normalizedCnMode = normalizeCnMode(cnMode);

    const traceIp = trace && trace.ip ? trace.ip : '';
    const locationToSet = buildLocationForCnMode(
      geoResult.data,
      normalizedCnMode,
      traceIp,
      geoResult.source
    );

    // 手动刷新时探测失败，不能让旧指纹与新位置配对。
    const storagePatch = {
      lastTraceFingerprint: trace?.fingerprint || '',
      lastTraceIp: traceIp
    };

    const nowTs = Date.now();
    const savedLocation = {
      ...locationToSet,
      updatedAt: nowTs,
      updateTime: new Date(nowTs).toLocaleString()
    };
    storagePatch.lastLocation = savedLocation;

    await chrome.storage.local.set(storagePatch);
    await syncBadge();
    const settings = { enabled, timezoneEnabled, cnMode: normalizedCnMode };
    const previous = computePageSpoofPayload({ ...settings, lastLocation: oldLocation });
    const next = computePageSpoofPayload({ ...settings, lastLocation: savedLocation });
    if (Object.keys(next).some(key => previous[key] !== next[key])) {
      await updateAllTabs();
    }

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

export async function checkIpAndUpdate(reason = 'event', { bypassCooldown = false, forceGeo = false } = {}) {
  // 手动刷新即使在暂停时也应执行，不能被自动检查吞掉。
  const priority = reason === 'manual' ? 2 : forceGeo ? 1 : 0;
  while (inFlightCheck) {
    if (priority <= inFlightPriority) {
      return inFlightCheck;
    }
    // 手动强制刷新时，循环等待前序非强制检测结束后再抢占执行
    await inFlightCheck.catch(() => {});
  }

  inFlightPriority = priority;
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

      if (forceGeo && reason === 'manual') {
        return await updateGeolocation();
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

      if (forceGeo || !lastLocation || !lastLocation.countryCode || !('timezone' in lastLocation)) {
        return await updateGeolocation();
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

      return await updateGeolocation(currentTrace);
    } finally {
      inFlightCheck = null;
      inFlightPriority = 0;
    }
  })();

  return inFlightCheck;
}

export async function setSpoofingEnabled(enabled) {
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

export async function setTimezoneEnabled(timezoneEnabled) {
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

  if (timezoneEnabled) {
    checkIpAndUpdate('timezone-enable', {
      bypassCooldown: true,
      forceGeo: !stored.lastLocation?.timezone
    });
  }
  return { ok: true, timezoneEnabled };
}

export async function setCnMode(rawMode) {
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
