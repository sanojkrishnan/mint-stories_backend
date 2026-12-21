const { timingSafeEqual } = require('node:crypto');
const { recordReceipt } = require('./storeReceipt.service');
const User = require('../models/User');
const { ApiError } = require('../middleware/errorHandler');

const { environment } = require('../config/env');
const providers = require('../config/providers');
const { products, week, weekly, welcome } = require('../config/rewards');
const { purchaseClockSkewMs } = require('../config/policy');

// Keep the regular price available for display and automatic expiry.
function productsFor(user, now = Date.now()) {
  const start = (user.registeredAt ?? user.createdAt)?.getTime();
  if (user.type !== 'registered' || user.returningViewer || user.weeklyOfferUsedAt || !(start <= now && now < start + week)) {
    return products;
  }
  return products.map(product => product === weekly
    ? { ...product, offer: { ...welcome, expiresAt: new Date(start + week) } }
    : product);
}

// Reevaluate access on each request so expiry needs no scheduled job.
function isVip(user) {
  return user.type === 'registered' && user.vipUntil > Date.now();
}

// Only authenticated store events can grant the fixed server-side catalogue.
async function receivePurchase(header, event) {
  const secret = providers.purchaseSecret;
  const expected = Buffer.from('Bearer ' + secret);
  const actual = Buffer.from(header || '');
  if (!secret || expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    throw new ApiError('Unauthorized notification.', 401);
  }
  if (event?.type !== 'NON_RENEWING_PURCHASE') return;
  const product = [...products, welcome].find(item => item.id === event.product_id);
  const sandbox = environment.nodeEnv !== 'production' && event.environment === 'SANDBOX';
  if (!product || (!sandbox && event.environment !== 'PRODUCTION') ||
      !['APP_STORE', 'PLAY_STORE'].includes(event.store) ||
      typeof event.app_user_id !== 'string' || !/^[a-f0-9]{24}$/.test(event.app_user_id) ||
      typeof event.transaction_id !== 'string' || !event.transaction_id ||
      !Number.isSafeInteger(event.purchased_at_ms) || event.purchased_at_ms <= 0 ||
      event.purchased_at_ms > Date.now() + purchaseClockSkewMs) {
    throw new ApiError('Invalid purchase.', 400);
  }
  const transaction = event.store + ':' + event.transaction_id;
  const fields = { purchaseIds: { $concatArrays: [{ $ifNull: ['$purchaseIds', []] }, [transaction]] } };
  if (product.coins) fields.coins = { $add: [{ $ifNull: ['$coins', 0] }, product.coins] };
  else {
    const purchased = new Date(event.purchased_at_ms);
    fields.vipStartedAt = { $cond: [{ $gt: ['$vipUntil', purchased] }, '$vipStartedAt', purchased] };
    fields.vipUntil = { $add: [{ $max: ['$vipUntil', purchased] }, product.days * 86400000] };
  }
  const filter = { _id: event.app_user_id, type: 'registered', deletionPending: { $ne: true }, purchaseIds: { $ne: transaction } };
  if (product === welcome) {
    // Use the store purchase instant even if delivery occurs after the deadline.
    const purchased = new Date(event.purchased_at_ms);
    const window = { $gt: new Date(event.purchased_at_ms - week), $lte: purchased };
    filter.$or = [{ registeredAt: window }, { registeredAt: null, createdAt: window }];
    filter.weeklyOfferUsedAt = null;
    filter.returningViewer = { $ne: true };
    fields.weeklyOfferUsedAt = purchased;
  }
  const result = await User.updateOne(filter, [{ $set: fields }], { updatePipeline: true });
  if (!result.matchedCount && !await User.exists({ _id: event.app_user_id, purchaseIds: transaction })) {
    throw new ApiError('Purchase account unavailable.', 409);
  }
  await recordReceipt(event, transaction, product);
}

module.exports = { isVip, products, welcome, productsFor, receivePurchase };
