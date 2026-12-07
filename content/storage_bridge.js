(() => {
  const BRIDGE_EVENT = '__ip_geo_sync_init__';

  chrome.storage.local.get(['enabled', 'lastLocation', 'timezoneEnabled', 'cnMode'], (data) => {
    const loc = data.lastLocation;
    const isCN = Boolean(loc && String(loc.countryCode || '').toUpperCase() === 'CN');
    const cnMode = data.cnMode === 'pause' || data.cnMode === 'ip' ? data.cnMode : 'privacy';
    const pausedByCn = isCN && cnMode === 'pause';

    const geoActive =
      data.enabled !== false &&
      !pausedByCn &&
      Boolean(loc && typeof loc.latitude === 'number' && typeof loc.longitude === 'number');

    const tzActive =
      data.timezoneEnabled !== false &&
      !pausedByCn &&
      Boolean(loc && typeof loc.timezone === 'string' && loc.timezone);

    const payload = {
      geoActive,
      latitude: geoActive ? loc.latitude : null,
      longitude: geoActive ? loc.longitude : null,
      tzActive,
      timeZone: tzActive ? loc.timezone : null
    };

    document.dispatchEvent(new CustomEvent(BRIDGE_EVENT, { detail: JSON.stringify(payload) }));
  });
})();
