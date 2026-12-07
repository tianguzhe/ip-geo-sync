(() => {
  const STATE_KEY = Symbol.for('__ip_geo_sync_state__');
  const BRIDGE_EVENT = '__ip_geo_sync_init__';

  if (window[STATE_KEY] && window[STATE_KEY].version === 2) {
    return;
  }

  const OrigDate = Date;
  const OrigDateProto = Date.prototype;
  const OrigDateTimeFormat = Intl.DateTimeFormat;
  const OrigFnToString = Function.prototype.toString;

  const nativeToStringMap = new WeakMap();
  let toStringPatched = false;

  const maskedToString = function toString() {
    if (nativeToStringMap.has(this)) {
      return nativeToStringMap.get(this);
    }
    return OrigFnToString.call(this);
  };
  nativeToStringMap.set(maskedToString, 'function toString() { [native code] }');

  function ensureToStringMask() {
    if (!toStringPatched) {
      try {
        Function.prototype.toString = maskedToString;
        toStringPatched = true;
      } catch (_) {}
    }
  }

  function restoreToStringMaskIfUnused(state) {
    if (toStringPatched && !state.geo.active && !state.geo.pending && !state.tz.active) {
      try {
        if (Function.prototype.toString === maskedToString) {
          Function.prototype.toString = OrigFnToString;
        }
        toStringPatched = false;
      } catch (_) {}
    }
  }

  function maskAsNative(fn, name) {
    const fnName = typeof name === 'string' ? name : (fn.name || '');
    nativeToStringMap.set(fn, `function ${fnName}() { [native code] }`);
    try {
      Object.defineProperty(fn, 'name', { value: fnName, configurable: true });
    } catch (_) {}
    return fn;
  }

  const geoObj = navigator.geolocation || null;
  const permsObj = navigator.permissions || null;

  const state = {
    version: 2,
    geo: {
      active: false,
      pending: true,
      latitude: null,
      longitude: null,
      nextWatchId: 1,
      watchers: new Map(),
      pendingQueue: [],
      pendingTimer: null,
      patched: false,
      hadOwnGeoMethods: geoObj
        ? {
            getCurrentPosition: Object.prototype.hasOwnProperty.call(geoObj, 'getCurrentPosition'),
            watchPosition: Object.prototype.hasOwnProperty.call(geoObj, 'watchPosition'),
            clearWatch: Object.prototype.hasOwnProperty.call(geoObj, 'clearWatch')
          }
        : null,
      hadOwnPermQuery: Boolean(permsObj && Object.prototype.hasOwnProperty.call(permsObj, 'query')),
      origGetCurrentPosition: geoObj ? geoObj.getCurrentPosition.bind(geoObj) : null,
      origWatchPosition: geoObj ? geoObj.watchPosition.bind(geoObj) : null,
      origClearWatch: geoObj ? geoObj.clearWatch.bind(geoObj) : null,
      origPermissionsQuery:
        permsObj && typeof permsObj.query === 'function' ? permsObj.query.bind(permsObj) : null
    },
    tz: {
      active: false,
      timeZone: null,
      patched: false,
      partsFormatters: new Map(),
      nameFormatters: new Map(),
      origMethods: {
        getTime: OrigDateProto.getTime,
        getTimezoneOffset: OrigDateProto.getTimezoneOffset,
        getFullYear: OrigDateProto.getFullYear,
        getMonth: OrigDateProto.getMonth,
        getDate: OrigDateProto.getDate,
        getDay: OrigDateProto.getDay,
        getHours: OrigDateProto.getHours,
        getMinutes: OrigDateProto.getMinutes,
        getSeconds: OrigDateProto.getSeconds,
        toString: OrigDateProto.toString,
        toDateString: OrigDateProto.toDateString,
        toTimeString: OrigDateProto.toTimeString,
        toLocaleString: OrigDateProto.toLocaleString,
        toLocaleDateString: OrigDateProto.toLocaleDateString,
        toLocaleTimeString: OrigDateProto.toLocaleTimeString,
        DateTimeFormat: OrigDateTimeFormat,
        DateCtor: OrigDate
      }
    },
    applyConfig: null
  };

  Object.defineProperty(window, STATE_KEY, {
    value: state,
    configurable: true,
    enumerable: false,
    writable: false
  });

  // ===== Geolocation Spoofing =====
  function makePosition() {
    const coords = {
      latitude: state.geo.latitude,
      longitude: state.geo.longitude,
      accuracy: Math.round((18 + Math.random() * 14) * 10) / 10,
      altitude: null,
      altitudeAccuracy: null,
      heading: null,
      speed: null,
      toJSON() {
        return {
          latitude: this.latitude,
          longitude: this.longitude,
          accuracy: this.accuracy,
          altitude: this.altitude,
          altitudeAccuracy: this.altitudeAccuracy,
          heading: this.heading,
          speed: this.speed
        };
      }
    };
    return {
      coords,
      timestamp: OrigDate.now(),
      toJSON() {
        return { coords: this.coords.toJSON(), timestamp: this.timestamp };
      }
    };
  }

  function makeGrantedPermissionStatus() {
    return {
      name: 'geolocation',
      state: 'granted',
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() {
        return false;
      }
    };
  }

  function flushPendingGeoQueue() {
    if (state.geo.pendingTimer) {
      clearTimeout(state.geo.pendingTimer);
      state.geo.pendingTimer = null;
    }
    state.geo.pending = false;
    const deliveredWatchIds = new Set();
    const queue = state.geo.pendingQueue.splice(0);
    for (const item of queue) {
      if (item.type === 'getCurrentPosition') {
        if (state.geo.active && typeof state.geo.latitude === 'number' && typeof state.geo.longitude === 'number') {
          if (typeof item.successCallback === 'function') {
            queueMicrotask(() => {
              try {
                item.successCallback(makePosition());
              } catch (_) {}
            });
          }
        } else if (state.geo.origGetCurrentPosition) {
          state.geo.origGetCurrentPosition(item.successCallback, item.errorCallback, item.options);
        }
      } else if (item.type === 'watchPosition') {
        if (!state.geo.watchers.has(item.id)) continue;
        deliveredWatchIds.add(item.id);
        if (state.geo.active && typeof state.geo.latitude === 'number' && typeof state.geo.longitude === 'number') {
          if (typeof item.successCallback === 'function') {
            queueMicrotask(() => {
              try {
                if (state.geo.watchers.has(item.id)) {
                  item.successCallback(makePosition());
                }
              } catch (_) {}
            });
          }
        } else if (state.geo.origWatchPosition) {
          const entry = state.geo.watchers.get(item.id);
          const nativeId = state.geo.origWatchPosition(item.successCallback, item.errorCallback, item.options);
          if (entry) entry.nativeId = nativeId;
        }
      } else if (item.type === 'permissionsQuery') {
        if (state.geo.active) {
          item.resolve(makeGrantedPermissionStatus());
        } else if (state.geo.origPermissionsQuery) {
          state.geo.origPermissionsQuery(item.descriptor).then(item.resolve, item.reject);
        } else {
          item.reject(new TypeError('Permissions API unavailable'));
        }
      }
    }
    return deliveredWatchIds;
  }

  function installGeoHooks() {
    if (state.geo.patched) return;
    ensureToStringMask();

    if (navigator.geolocation && state.geo.origGetCurrentPosition) {
      navigator.geolocation.getCurrentPosition = maskAsNative(function getCurrentPosition(
        successCallback,
        errorCallback,
        options
      ) {
        if (state.geo.pending) {
          state.geo.pendingQueue.push({
            type: 'getCurrentPosition',
            successCallback,
            errorCallback,
            options
          });
          return;
        }
        if (!state.geo.active || typeof state.geo.latitude !== 'number' || typeof state.geo.longitude !== 'number') {
          return state.geo.origGetCurrentPosition(successCallback, errorCallback, options);
        }
        if (typeof successCallback === 'function') {
          queueMicrotask(() => {
            try {
              successCallback(makePosition());
            } catch (_) {}
          });
        }
      }, 'getCurrentPosition');

      navigator.geolocation.watchPosition = maskAsNative(function watchPosition(
        successCallback,
        errorCallback,
        options
      ) {
        if (!state.geo.pending && (!state.geo.active || typeof state.geo.latitude !== 'number' || typeof state.geo.longitude !== 'number')) {
          return state.geo.origWatchPosition(successCallback, errorCallback, options);
        }
        const id = state.geo.nextWatchId++;
        state.geo.watchers.set(id, { successCallback, errorCallback, options, nativeId: null });
        if (state.geo.pending) {
          state.geo.pendingQueue.push({
            type: 'watchPosition',
            id,
            successCallback,
            errorCallback,
            options
          });
        } else if (typeof successCallback === 'function') {
          queueMicrotask(() => {
            try {
              if (state.geo.watchers.has(id)) {
                successCallback(makePosition());
              }
            } catch (_) {}
          });
        }
        return id;
      }, 'watchPosition');

      navigator.geolocation.clearWatch = maskAsNative(function clearWatch(id) {
        if (state.geo.watchers.has(id)) {
          const entry = state.geo.watchers.get(id);
          state.geo.watchers.delete(id);
          if (entry && entry.nativeId !== null && state.geo.origClearWatch) {
            return state.geo.origClearWatch(entry.nativeId);
          }
          return;
        }
        return state.geo.origClearWatch(id);
      }, 'clearWatch');
    }

    if (navigator.permissions && state.geo.origPermissionsQuery) {
      navigator.permissions.query = maskAsNative(function query(descriptor) {
        if (descriptor && descriptor.name === 'geolocation') {
          if (state.geo.pending) {
            return new Promise((resolve, reject) => {
              state.geo.pendingQueue.push({ type: 'permissionsQuery', descriptor, resolve, reject });
            });
          }
          if (state.geo.active) {
            return Promise.resolve(makeGrantedPermissionStatus());
          }
        }
        return state.geo.origPermissionsQuery(descriptor);
      }, 'query');
    }

    state.geo.patched = true;
  }

  function restoreGeoHooks() {
    state.geo.active = false;
    flushPendingGeoQueue();
    for (const entry of state.geo.watchers.values()) {
      if (entry && entry.nativeId !== null && state.geo.origClearWatch) {
        try {
          state.geo.origClearWatch(entry.nativeId);
        } catch (_) {}
      }
    }
    state.geo.watchers.clear();

    if (!state.geo.patched) return;
    if (navigator.geolocation) {
      if (state.geo.hadOwnGeoMethods && state.geo.hadOwnGeoMethods.getCurrentPosition) {
        navigator.geolocation.getCurrentPosition = state.geo.origGetCurrentPosition;
      } else {
        delete navigator.geolocation.getCurrentPosition;
      }
      if (state.geo.hadOwnGeoMethods && state.geo.hadOwnGeoMethods.watchPosition) {
        navigator.geolocation.watchPosition = state.geo.origWatchPosition;
      } else {
        delete navigator.geolocation.watchPosition;
      }
      if (state.geo.hadOwnGeoMethods && state.geo.hadOwnGeoMethods.clearWatch) {
        navigator.geolocation.clearWatch = state.geo.origClearWatch;
      } else {
        delete navigator.geolocation.clearWatch;
      }
    }
    if (navigator.permissions && state.geo.origPermissionsQuery) {
      if (state.geo.hadOwnPermQuery) {
        navigator.permissions.query = state.geo.origPermissionsQuery;
      } else {
        delete navigator.permissions.query;
      }
    }
    state.geo.patched = false;
  }

  // ===== Timezone Spoofing =====
  const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function isValidTimeZone(tz) {
    if (typeof tz !== 'string' || !tz) return false;
    try {
      new OrigDateTimeFormat('en-US', { timeZone: tz });
      return true;
    } catch (_) {
      return false;
    }
  }

  function getPartsFormatter(tz) {
    let fmt = state.tz.partsFormatters.get(tz);
    if (!fmt) {
      fmt = new OrigDateTimeFormat('en-US', {
        timeZone: tz,
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      });
      state.tz.partsFormatters.set(tz, fmt);
    }
    return fmt;
  }

  function getLongTzName(tz, dateObj) {
    let fmt = state.tz.nameFormatters.get(tz);
    if (!fmt) {
      fmt = new OrigDateTimeFormat('en-US', {
        timeZone: tz,
        timeZoneName: 'long'
      });
      state.tz.nameFormatters.set(tz, fmt);
    }
    try {
      const part = fmt.formatToParts(dateObj).find((p) => p.type === 'timeZoneName');
      return part ? part.value : tz;
    } catch (_) {
      return tz;
    }
  }

  function getTimeZoneOffsetMinutes(tz, ms) {
    if (!Number.isFinite(ms)) return NaN;
    const secMs = Math.floor(ms / 1000) * 1000;
    const parts = getPartsFormatter(tz).formatToParts(new OrigDate(secMs));
    let year = 0;
    let month = 1;
    let day = 1;
    let hour = 0;
    let minute = 0;
    let second = 0;
    for (const part of parts) {
      if (part.type === 'year') year = Number(part.value);
      else if (part.type === 'month') month = Number(part.value);
      else if (part.type === 'day') day = Number(part.value);
      else if (part.type === 'hour') hour = Number(part.value) % 24;
      else if (part.type === 'minute') minute = Number(part.value);
      else if (part.type === 'second') second = Number(part.value);
    }
    const localAsUtc = OrigDate.UTC(year, month - 1, day, hour, minute, second);
    const diffMin = Math.round((secMs - localAsUtc) / 60000);
    return diffMin === 0 ? 0 : diffMin;
  }

  function getShiftedDate(dateObj) {
    const ms = state.tz.origMethods.getTime.call(dateObj);
    if (!Number.isFinite(ms)) return null;
    const offsetMin = getTimeZoneOffsetMinutes(state.tz.timeZone, ms);
    return {
      shifted: new OrigDate(ms - offsetMin * 60000),
      offsetMin
    };
  }

  function pad2(n) {
    return n < 10 ? `0${n}` : String(n);
  }

  function pad4(n) {
    const sign = n < 0 ? '-' : '';
    const abs = Math.abs(n);
    return sign + String(abs).padStart(4, '0');
  }

  function formatGmtOffset(offsetMin) {
    const sign = offsetMin <= 0 ? '+' : '-';
    const abs = Math.abs(offsetMin);
    const hh = pad2(Math.floor(abs / 60));
    const mm = pad2(abs % 60);
    return `GMT${sign}${hh}${mm}`;
  }

  function formatDatePart(shifted) {
    return `${WEEKDAYS[shifted.getUTCDay()]} ${MONTHS[shifted.getUTCMonth()]} ${pad2(shifted.getUTCDate())} ${pad4(shifted.getUTCFullYear())}`;
  }

  function formatTimePart(dateObj, shifted, offsetMin) {
    const hms = `${pad2(shifted.getUTCHours())}:${pad2(shifted.getUTCMinutes())}:${pad2(shifted.getUTCSeconds())}`;
    const gmt = formatGmtOffset(offsetMin);
    const tzName = getLongTzName(state.tz.timeZone, dateObj);
    return `${hms} ${gmt} (${tzName})`;
  }

  function injectTzOption(options) {
    if (options === undefined) {
      return { timeZone: state.tz.timeZone };
    }
    if (options === null || typeof options !== 'object') {
      return options;
    }
    if (options.timeZone !== undefined) {
      return options;
    }
    return Object.assign({}, options, { timeZone: state.tz.timeZone });
  }

  function installTimezoneHooks() {
    if (state.tz.patched) return;
    ensureToStringMask();

    const orig = state.tz.origMethods;

    OrigDateProto.getTimezoneOffset = maskAsNative(function getTimezoneOffset() {
      if (!state.tz.active || !state.tz.timeZone) {
        return orig.getTimezoneOffset.call(this);
      }
      return getTimeZoneOffsetMinutes(state.tz.timeZone, orig.getTime.call(this));
    }, 'getTimezoneOffset');

    const getterMap = [
      ['getFullYear', 'getUTCFullYear'],
      ['getMonth', 'getUTCMonth'],
      ['getDate', 'getUTCDate'],
      ['getDay', 'getUTCDay'],
      ['getHours', 'getUTCHours'],
      ['getMinutes', 'getUTCMinutes'],
      ['getSeconds', 'getUTCSeconds']
    ];
    for (const [localMethod, utcMethod] of getterMap) {
      OrigDateProto[localMethod] = maskAsNative(function () {
        if (!state.tz.active || !state.tz.timeZone) {
          return orig[localMethod].call(this);
        }
        const info = getShiftedDate(this);
        return info ? info.shifted[utcMethod]() : NaN;
      }, localMethod);
    }

    OrigDateProto.toDateString = maskAsNative(function toDateString() {
      if (!state.tz.active || !state.tz.timeZone) {
        return orig.toDateString.call(this);
      }
      const info = getShiftedDate(this);
      return info ? formatDatePart(info.shifted) : 'Invalid Date';
    }, 'toDateString');

    OrigDateProto.toTimeString = maskAsNative(function toTimeString() {
      if (!state.tz.active || !state.tz.timeZone) {
        return orig.toTimeString.call(this);
      }
      const info = getShiftedDate(this);
      return info ? formatTimePart(this, info.shifted, info.offsetMin) : 'Invalid Date';
    }, 'toTimeString');

    OrigDateProto.toString = maskAsNative(function toString() {
      if (!state.tz.active || !state.tz.timeZone) {
        return orig.toString.call(this);
      }
      const info = getShiftedDate(this);
      return info ? `${formatDatePart(info.shifted)} ${formatTimePart(this, info.shifted, info.offsetMin)}` : 'Invalid Date';
    }, 'toString');

    for (const localeMethod of ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString']) {
      OrigDateProto[localeMethod] = maskAsNative(function (locales, options) {
        if (!state.tz.active || !state.tz.timeZone) {
          return orig[localeMethod].call(this, locales, options);
        }
        return orig[localeMethod].call(this, locales, injectTzOption(options));
      }, localeMethod);
    }

    const PatchedDateTimeFormat = new Proxy(OrigDateTimeFormat, {
      apply(target, thisArg, argList) {
        const nextArgs = state.tz.active && state.tz.timeZone
          ? [argList[0], injectTzOption(argList[1])]
          : argList;
        return Reflect.apply(target, thisArg, nextArgs);
      },
      construct(target, argList, newTarget) {
        const nextArgs = state.tz.active && state.tz.timeZone
          ? [argList[0], injectTzOption(argList[1])]
          : argList;
        return Reflect.construct(target, nextArgs, newTarget);
      }
    });
    nativeToStringMap.set(PatchedDateTimeFormat, OrigFnToString.call(OrigDateTimeFormat));
    Object.defineProperty(Intl, 'DateTimeFormat', {
      value: PatchedDateTimeFormat,
      configurable: true,
      writable: true
    });

    try {
      const ProxiedDate = new Proxy(OrigDate, {
        apply() {
          return new OrigDate().toString();
        }
      });
      nativeToStringMap.set(ProxiedDate, OrigFnToString.call(OrigDate));
      Object.defineProperty(window, 'Date', {
        value: ProxiedDate,
        configurable: true,
        writable: true
      });
    } catch (_) {}

    state.tz.patched = true;
  }

  function restoreTimezoneHooks() {
    state.tz.active = false;
    state.tz.timeZone = null;
    if (!state.tz.patched) return;

    const orig = state.tz.origMethods;
    OrigDateProto.getTimezoneOffset = orig.getTimezoneOffset;
    OrigDateProto.getFullYear = orig.getFullYear;
    OrigDateProto.getMonth = orig.getMonth;
    OrigDateProto.getDate = orig.getDate;
    OrigDateProto.getDay = orig.getDay;
    OrigDateProto.getHours = orig.getHours;
    OrigDateProto.getMinutes = orig.getMinutes;
    OrigDateProto.getSeconds = orig.getSeconds;
    OrigDateProto.toString = orig.toString;
    OrigDateProto.toDateString = orig.toDateString;
    OrigDateProto.toTimeString = orig.toTimeString;
    OrigDateProto.toLocaleString = orig.toLocaleString;
    OrigDateProto.toLocaleDateString = orig.toLocaleDateString;
    OrigDateProto.toLocaleTimeString = orig.toLocaleTimeString;

    try {
      Object.defineProperty(Intl, 'DateTimeFormat', {
        value: orig.DateTimeFormat,
        configurable: true,
        writable: true
      });
    } catch (_) {}

    try {
      Object.defineProperty(window, 'Date', {
        value: orig.DateCtor,
        configurable: true,
        writable: true
      });
    } catch (_) {}

    state.tz.patched = false;
  }

  let bridgeCleaned = false;
  const onBridgeEvent = (event) => {
    cleanupBridge();
    try {
      const payload = typeof event.detail === 'string' ? JSON.parse(event.detail) : event.detail;
      state.applyConfig(payload);
    } catch (_) {
      flushPendingGeoQueue();
    }
  };

  function cleanupBridge() {
    if (bridgeCleaned) return;
    bridgeCleaned = true;
    document.removeEventListener(BRIDGE_EVENT, onBridgeEvent);
  }

  // ===== Unified Controller =====
  state.applyConfig = function applyConfig(cfg) {
    if (!cfg || typeof cfg !== 'object') return;
    cleanupBridge();

    // 1. Geolocation
    if (cfg.geoActive && typeof cfg.latitude === 'number' && typeof cfg.longitude === 'number') {
      const coordsChanged =
        state.geo.latitude !== cfg.latitude || state.geo.longitude !== cfg.longitude;
      state.geo.latitude = cfg.latitude;
      state.geo.longitude = cfg.longitude;
      state.geo.active = true;
      installGeoHooks();
      const deliveredWatchIds = flushPendingGeoQueue();

      if (coordsChanged && state.geo.watchers.size > 0) {
        for (const [id, entry] of state.geo.watchers.entries()) {
          if (deliveredWatchIds.has(id)) continue;
          if (entry && typeof entry.successCallback === 'function') {
            queueMicrotask(() => {
              try {
                entry.successCallback(makePosition());
              } catch (_) {}
            });
          }
        }
      }
    } else if (cfg.geoActive === false) {
      restoreGeoHooks();
    } else {
      flushPendingGeoQueue();
    }

    // 2. Timezone
    if (cfg.tzActive && isValidTimeZone(cfg.timeZone)) {
      state.tz.timeZone = cfg.timeZone;
      state.tz.active = true;
      installTimezoneHooks();
    } else if (cfg.tzActive === false || !cfg.timeZone) {
      restoreTimezoneHooks();
    }

    restoreToStringMaskIfUnused(state);
  };

  // Install geo hooks synchronously at document_start to eliminate early-call race conditions
  installGeoHooks();
  state.geo.pendingTimer = setTimeout(() => {
    if (state.geo.pending) {
      restoreGeoHooks();
      restoreToStringMaskIfUnused(state);
    }
  }, 2500);

  document.addEventListener(BRIDGE_EVENT, onBridgeEvent, { once: true });
})();
