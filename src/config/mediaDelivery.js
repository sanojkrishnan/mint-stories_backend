const { createPrivateKey } = require('node:crypto');

// Resolve the transport once, before Express can accept traffic.
function mediaDelivery(env) {
  const production = env.NODE_ENV === 'production';
  const mode = env.MEDIA_DELIVERY_MODE || 'auto';
  if (!['auto', 'edge', 'local'].includes(mode) || (production && mode === 'local')) {
    throw new Error('Invalid MEDIA_DELIVERY_MODE');
  }
  if (!production && mode !== 'edge') return { mode: 'local' };
  const bad = [];
  let origin, privateKey;
  try {
    const url = new URL(env.MEDIA_WORKER_BASE_URL);
    const simulated = !production && url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
    if ((!simulated && url.protocol !== 'https:') || url.username || url.password || url.search || url.hash ||
        url.pathname !== '/' || /[?#]/.test(env.MEDIA_WORKER_BASE_URL) || (production && (!url.hostname.includes('.') || /^\d+\./.test(url.hostname))) ||
        (env.NODE_ENV === 'test' && !simulated)) throw Error();
    origin = url.origin;
  } catch { bad.push('MEDIA_WORKER_BASE_URL'); }
  const kid = env.PLAYBACK_SIGNING_KEY_ID;
  if (!/^[a-zA-Z0-9_-]{1,48}$/.test(kid || '')) bad.push('PLAYBACK_SIGNING_KEY_ID');
  try {
    privateKey = createPrivateKey((env.PLAYBACK_PRIVATE_KEY || '').replace(/\\n/g, '\n'));
    if (privateKey.asymmetricKeyType !== 'ec' || privateKey.asymmetricKeyDetails.namedCurve !== 'prime256v1') throw Error();
  } catch { bad.push('PLAYBACK_PRIVATE_KEY'); }
  const secret = env.MEDIA_STATUS_SECRET || '';
  if (!/^[a-zA-Z0-9_-]{43,128}$/.test(secret) || new Set(secret).size < 10 ||
      [env.JWT_ACCESS_SECRET, env.JWT_ADMIN_SECRET, env.PLAYBACK_SIGNING_SECRET, env.OFFER_HISTORY_SECRET].includes(secret)) {
    bad.push('MEDIA_STATUS_SECRET');
  }
  if (production) {
    if (!/^[0-9a-f]{32}$/i.test(env.R2_ACCOUNT_ID || '')) bad.push('R2_ACCOUNT_ID');
    if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(env.R2_BUCKET || '')) bad.push('R2_BUCKET');
    for (const key of ['R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY']) {
      if (!/^[a-zA-Z0-9_+\/=-]{20,128}$/.test(env[key] || '')) bad.push(key);
    }
    if (env.R2_ACCESS_KEY_ID && env.R2_ACCESS_KEY_ID === env.R2_SECRET_ACCESS_KEY) bad.push('R2_SECRET_ACCESS_KEY');
  }
  if (bad.length) throw new Error('Invalid edge configuration: ' + bad.join(', '));
  return { mode: 'edge', origin, kid, privateKey, secret };
}
module.exports = { mediaDelivery };
