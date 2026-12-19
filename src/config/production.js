const { isIP } = require('node:net');

// Reject unsafe service URLs without including credentials in startup errors.
function secureAddress(value, name, originOnly = false) {
  let address;
  try { address = new URL(value); } catch { throw new Error('Invalid ' + name); }
  if (address.protocol !== 'https:' || address.username || address.password ||
      address.search || address.hash || (originOnly && address.origin !== value)) {
    throw new Error('Invalid HTTPS configuration for ' + name);
  }
}

// Only explicitly listed ingress addresses may supply forwarded headers.
function productionSettings(config, origins) {
  const proxies = (config.TRUSTED_PROXY_IPS || '').split(',').map(value => value.trim()).filter(Boolean);
  if (!proxies.length || proxies.some(address => !isIP(address))) throw new Error('Invalid TRUSTED_PROXY_IPS');
  if (!origins.length) throw new Error('Missing CORS_ORIGINS');
  for (const origin of origins) secureAddress(origin, 'CORS_ORIGINS', true);
  secureAddress(config.API_PUBLIC_BASE_URL, 'API_PUBLIC_BASE_URL');
  secureAddress(config.OTP_DELIVERY_URL, 'OTP_DELIVERY_URL');
  if (!config.OTP_DELIVERY_TOKEN?.trim()) throw new Error('Missing OTP_DELIVERY_TOKEN');
  const secrets = [config.JWT_ACCESS_SECRET, config.JWT_ADMIN_SECRET,
    config.OTP_HASH_SECRET, config.PLAYBACK_SIGNING_SECRET, config.OFFER_HISTORY_SECRET];
  if (new Set(secrets).size !== secrets.length || secrets.some(key => new Set(key).size < 10)) {
    throw new Error('Use independent random signing secrets');
  }
  const options = new URLSearchParams(config.MONGODB_URI.split('?')[1]);
  for (const [name, value] of options) {
    if (/^(tls|ssl)$/i.test(name) && value !== 'true' ||
        /^(tlsInsecure|tlsAllowInvalidCertificates|tlsAllowInvalidHostnames)$/i.test(name) && value !== 'false') {
      throw new Error('Unsafe MongoDB TLS options');
    }
  }
  return proxies;
}

module.exports = { productionSettings };
