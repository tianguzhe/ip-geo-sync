export const VALID_CN_MODES = new Set(['privacy', 'pause', 'ip']);
export const DEFAULT_CN_MODE = 'privacy';

export const VALID_WEBRTC_POLICIES = new Set([
  'default_public_and_private_interfaces',
  'default_public_interface_only',
  'disable_non_proxied_udp'
]);

const DEFAULT_WEBRTC_CONFIG = {
  enabled: true,
  policy: 'disable_non_proxied_udp',
  blockSupport: true,
  blockMediaDevices: false,
  blockAdditional: false
};

export const FALLBACK_LOCATION = {
  latitude: 0.00,
  longitude: 0.00,
  country: '中国 (隐私保护)',
  countryCode: 'CN'
};

export function normalizeCnMode(raw) {
  return VALID_CN_MODES.has(raw) ? raw : DEFAULT_CN_MODE;
}

export function normalizeWebRtcConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const policy = VALID_WEBRTC_POLICIES.has(src.policy)
    ? src.policy
    : DEFAULT_WEBRTC_CONFIG.policy;
  return {
    enabled: typeof src.enabled === 'boolean' ? src.enabled : DEFAULT_WEBRTC_CONFIG.enabled,
    policy,
    blockSupport: typeof src.blockSupport === 'boolean' ? src.blockSupport : DEFAULT_WEBRTC_CONFIG.blockSupport,
    blockMediaDevices: typeof src.blockMediaDevices === 'boolean' ? src.blockMediaDevices : DEFAULT_WEBRTC_CONFIG.blockMediaDevices,
    blockAdditional: typeof src.blockAdditional === 'boolean' ? src.blockAdditional : DEFAULT_WEBRTC_CONFIG.blockAdditional
  };
}
