function sanitizeTimeZone(tz) {
  if (typeof tz !== 'string') return '';
  const trimmed = tz.trim();
  if (!trimmed) return '';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed });
    return trimmed;
  } catch (_) {
    return '';
  }
}

function parseCoordinate(value, limit) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return NaN;
  const coordinate = Number(value);
  return Math.abs(coordinate) <= limit ? coordinate : NaN;
}

export function isIpAddress(ip) {
  if (typeof ip !== 'string') return false;
  if (/^([0-9]{1,3}\.){3}[0-9]{1,3}$/.test(ip)) {
    return ip.split('.').every(part => Number(part) <= 255);
  }
  if (!ip.includes(':') || !/^[a-f0-9:.]+$/i.test(ip)) return false;
  try {
    new URL(`https://[${ip}]/`);
    return true;
  } catch {
    return false;
  }
}

const GEO_PROVIDERS = [
  {
    name: 'ipwho.is',
    url: 'https://ipwho.is/',
    parse: (data) => {
      if (!data || data.success === false) return null;
      const latitude = parseCoordinate(data.latitude, 90);
      const longitude = parseCoordinate(data.longitude, 180);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
      const tzRaw = data.timezone && typeof data.timezone === 'object' ? data.timezone.id : data.timezone;
      const ispRaw = data.connection && typeof data.connection === 'object'
        ? (data.connection.isp || data.connection.org || '')
        : '';
      return {
        ip: data.ip || '',
        country: data.country || 'Unknown',
        countryCode: (data.country_code || '').toUpperCase(),
        city: data.city || '',
        region: data.region || '',
        timezone: sanitizeTimeZone(tzRaw),
        isp: String(ispRaw || '').trim(),
        latitude,
        longitude
      };
    }
  },
  {
    name: 'ipapi.co',
    url: 'https://ipapi.co/json/',
    parse: (data) => {
      if (!data || data.error) return null;
      const latitude = parseCoordinate(data.latitude, 90);
      const longitude = parseCoordinate(data.longitude, 180);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
      return {
        ip: data.ip || '',
        country: data.country_name || data.country || 'Unknown',
        countryCode: (data.country_code || '').toUpperCase(),
        city: data.city || '',
        region: data.region || '',
        timezone: sanitizeTimeZone(data.timezone),
        isp: String(data.org || '').trim(),
        latitude,
        longitude
      };
    }
  },
  {
    name: 'geojs.io',
    url: 'https://get.geojs.io/v1/ip/geo.json',
    parse: (data) => {
      if (!data) return null;
      const latitude = parseCoordinate(data.latitude, 90);
      const longitude = parseCoordinate(data.longitude, 180);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
      return {
        ip: data.ip || '',
        country: data.country || 'Unknown',
        countryCode: (data.country_code || '').toUpperCase(),
        city: data.city || '',
        region: data.region || '',
        timezone: sanitizeTimeZone(data.timezone),
        isp: String(data.organization_name || data.organization || '').trim(),
        latitude,
        longitude
      };
    }
  }
];

const IP_TRACE_PROVIDERS = [
  {
    url: 'https://www.cloudflare.com/cdn-cgi/trace',
    parse: (text) => {
      const ipMatch = text.match(/^ip=(.+)$/m);
      if (!ipMatch) return null;
      const locMatch = text.match(/^loc=(.+)$/m);
      const coloMatch = text.match(/^colo=(.+)$/m);
      return {
        ip: ipMatch[1].trim(),
        loc: locMatch ? locMatch[1].trim().toUpperCase() : '',
        colo: coloMatch ? coloMatch[1].trim().toUpperCase() : ''
      };
    }
  },
  {
    url: 'https://api64.ipify.org',
    parse: (text) => {
      const ip = text.trim();
      return ip ? { ip, loc: '', colo: '' } : null;
    }
  }
];

const TRACE_TIMEOUT_MS = 4000;
const GEO_TIMEOUT_MS = 4500;

export async function fetchWithTimeout(url, timeoutMs, format) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
    if (!response.ok) {
      controller.abort();
      throw new Error(`HTTP ${response.status}`);
    }
    // 收到响应头后仍需限制正文读取时间。
    return await response[format]();
  } finally {
    clearTimeout(timer);
  }
}

// URL 解析器统一 IPv6 大小写、零压缩与内嵌 IPv4 写法。
export function buildTraceFingerprint({ ip }) {
  return ip.includes(':') ? 'v6:' + new URL(`https://[${ip}]/`).hostname.slice(1, -1) : 'v4:' + ip;
}

// 探测与定位并发运行，分别保存状态，避免覆盖另一组接口的失败记录。
function providerPool(key, providers, timeout, format, valid) {
  let pending;
  let failures = {};

  async function run() {
    const session = chrome.storage.session;
    try {
      if (session) failures = (await session.get(key))[key] ?? {};
    } catch { /* session 暂时不可用时保留内存状态 */ }

    let dirty = false;
    let retryAt = Infinity;
    try {
      for (const provider of providers) {
        const id = provider.url;
        const previous = failures[id];
        if (previous?.until > Date.now()) {
          retryAt = Math.min(retryAt, previous.until);
          continue;
        }
        try {
          const data = provider.parse(await fetchWithTimeout(id, timeout, format));
          if (!data || !valid(data)) throw new Error('Invalid response');
          if (previous) {
            delete failures[id];
            dirty = true;
          }
          return { ok: true, data, source: provider.name };
        } catch {
          // 前两次退避 15、30 秒，连续三次失败后熔断 5 分钟，最长 30 分钟。
          const count = Math.min(6, (previous?.count ?? 0) + 1);
          const delay = count < 3 ? 15000 * 2 ** (count - 1) : Math.min(1800000, 300000 * 2 ** (count - 3));
          const until = Date.now() + delay;
          failures[id] = { count, until };
          retryAt = Math.min(retryAt, until);
          dirty = true;
        }
      }
      return { ok: false, retryAt, error: '所有服务暂不可用' };
    } finally {
      if (dirty) {
        try {
          await session?.set({ [key]: failures });
        } catch { /* 保留内存状态 */ }
      }
    }
  }

  // 冷却结束后仅允许一次恢复探测，多个调用者共享结果。
  return () => pending ??= run().finally(() => { pending = null; });
}

const fetchTrace = providerPool('traceFailures', IP_TRACE_PROVIDERS, TRACE_TIMEOUT_MS, 'text',
  data => isIpAddress(data.ip));

export async function fetchCurrentTrace() {
  const result = await fetchTrace();
  return result.ok ? { ...result.data, fingerprint: buildTraceFingerprint(result.data) } : null;
}

export const fetchGeoFromProviders = providerPool('geoFailures', GEO_PROVIDERS, GEO_TIMEOUT_MS, 'json',
  data => /^[A-Z]{2}$/.test(data.countryCode) && (!data.ip || isIpAddress(data.ip)));
