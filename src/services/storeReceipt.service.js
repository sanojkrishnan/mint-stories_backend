const { createHmac, createHash } = require('node:crypto');
const { environment } = require('../config/env');
const { StoreReceipt } = require('../models/Earnings');

// Keep transaction and buyer identifiers out of the financial report collection.
function receiptKey(value) {
  return createHmac('sha256', environment.offerHistorySecret || environment.playbackSigningSecret)
    .update('store-receipt:' + value).digest('hex');
}

// Store actual local gross prices only when the notification includes both fields.
async function recordReceipt(event, transaction, product) {
  if (event.environment !== 'PRODUCTION') return;
  const receipt = {
    buyer: receiptKey(event.app_user_id), purchasedAt: new Date(event.purchased_at_ms),
    product: product.id, coins: product.coins || 0,
  };
  const price = event.price_in_purchased_currency;
  if (Number.isFinite(price) && price >= 0 && typeof event.currency === 'string' && /^[A-Z]{3}$/.test(event.currency)) {
    const digits = new Intl.NumberFormat('en', { style: 'currency', currency: event.currency })
      .resolvedOptions().maximumFractionDigits;
    const amount = Math.round(price * 10 ** digits);
    if (Number.isSafeInteger(amount)) Object.assign(receipt, { amountMinor: amount, currency: event.currency });
  }
  // A webhook retry can repair an interrupted write without counting a second sale.
  const transactionId = createHash('sha256').update(transaction).digest('hex');
  await StoreReceipt.updateOne({ _id: transactionId }, { $setOnInsert: receipt }, { upsert: true });
}

module.exports = { recordReceipt };
