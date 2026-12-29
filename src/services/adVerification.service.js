const { environment } = require('../config/env');
const providers = require('../config/providers');
const { verify } = require('node:crypto');
const { ApiError } = require('../middleware/errorHandler');
let keys = [];
let expires = 0;
let pendingKeys;

// Fetch once for concurrent callbacks and cache only a usable provider response.
async function loadKeys() {
  try {
    const response = await fetch(environment.adKeysUrl, {
      redirect: 'error', signal: AbortSignal.timeout(environment.adKeysTimeoutMs),
    });
    if (!response.ok) throw new Error();
    const result = await response.json();
    if (!Array.isArray(result?.keys) || !result.keys.length ||
        !result.keys.every(item => item?.keyId != null && typeof item.pem === 'string')) throw new Error();
    keys = result.keys;
    expires = Date.now() + environment.adKeysCacheMs;
  } catch {
    throw new ApiError('Verification unavailable.', 503, 'VERIFICATION_UNAVAILABLE');
  }
}

// Validate the untouched query bytes before reading any reward identifiers.
module.exports = async function verifyAd(url) {
  const invalid = new ApiError('Invalid reward.', 403, 'INVALID_REWARD');
  const raw = url.slice(url.indexOf('?') + 1);
  const match = /^(.+)&signature=([\w-]+={0,2})&key_id=(\d+)$/.exec(raw);
  if (!match || !providers.adUnitIds) throw invalid;
  if (Date.now() >= expires) {
    pendingKeys ??= loadKeys().finally(() => { pendingKeys = undefined; });
    await pendingKeys;
  }
  const key = keys.find(item => String(item.keyId) === match[3]);
  if (!key || !verify('sha256', Buffer.from(match[1]), key.pem, Buffer.from(match[2], 'base64url'))) {
    throw invalid;
  }
  const query = new URLSearchParams(match[1]);
  const userId = query.get('user_id');
  const transaction = query.get('transaction_id');
  const custom = query.get('custom_data');
  const target = /^(episode|task):([a-f0-9]{24})$/.exec(custom) || /^(checkin):(\d{4}-\d{2}-\d{2})$/.exec(custom);
  if (target?.[1] === 'checkin') {
    const timestamp = Number(query.get('timestamp'));
    const milliseconds = timestamp >= 1e15 ? timestamp / 1000 : timestamp;
    if (!timestamp || new Date(milliseconds).toJSON()?.slice(0, 10) !== target[2]) throw invalid;
  }
  if (!target || !/^[a-f0-9]{24}$/.test(userId) || !transaction ||
      !query.get('ad_unit') || !providers.adUnitIds.split(',').some(unit => unit.trim().split('/').at(-1) === query.get('ad_unit'))) throw invalid;
  return { userId, transaction, kind: target[1], id: target[2] };
};
