const Drama = require('../models/Drama');
const Episode = require('../models/Episode');
const User = require('../models/User');
const { StoreReceipt, AdRevenue } = require('../models/Earnings');
const { dateRange } = require('./adminAnalytics.service');
const { catalogue, settings } = require('./socialRewards.service');
const { ApiError } = require('../middleware/errorHandler');

// Use the same half-open UTC intervals as the viewing dashboard.
function interval(query) {
  const { from, to } = dateRange(query);
  return { $gte: from, $lt: to };
}

// Count each buyer once even if they purchased both VIP and coin products.
async function earnings(query) {
  const range = interval(query);
  const [receipts, ads, config, activeVip, purchaseAccounts] = await Promise.all([
    StoreReceipt.aggregate([
      { $match: { purchasedAt: range } },
      { $facet: {
        buyers: [
          { $group: { _id: '$buyer', coins: { $max: { $cond: [{ $gt: ['$coins', 0] }, 1, 0] } },
            vip: { $max: { $cond: [{ $eq: ['$coins', 0] }, 1, 0] } } } },
          { $group: { _id: null, total: { $sum: 1 }, coins: { $sum: '$coins' }, vip: { $sum: '$vip' } } },
        ],
        sales: [{ $group: { _id: { product: '$product', currency: { $ifNull: ['$currency', null] } },
          orders: { $sum: 1 }, coins: { $sum: '$coins' }, amountMinor: { $sum: '$amountMinor' } } }],
      } },
    ]),
    AdRevenue.aggregate([{ $match: { day: range } }, { $group: {
      _id: { $eq: ['$episodeId', null] }, amountMinor: { $sum: '$amountMinor' },
      impressions: { $sum: '$impressions' }, days: { $addToSet: '$day' },
    } }]),
    settings(),
    User.countDocuments({ type: 'registered', vipUntil: { $gt: new Date() } }),
    User.countDocuments({ 'purchaseIds.0': { $exists: true } }),
  ]);
  const { buyers, sales } = receipts[0];
  const products = catalogue(config).map(product => ({
    id: product.id, price: product.price, coins: product.coins,
    name: product.coins ? product.coins + ' Mint Coins' :
      product.id.endsWith('_welcome') ? 'Weekly VIP (welcome)' : product.title + ' VIP',
  }));
  return { buyers: buyers[0] || null, sales, products, activeVip, purchaseAccounts, ads };
}

// Include the full catalogue so missing daily amounts can be entered from each episode.
async function adBreakdown(query) {
  const { dramaId, page, limit } = query;
  const range = interval(query);
  const model = dramaId ? Episode : Drama;
  const filter = dramaId ? { dramaId } : {};
  const [total, records] = await Promise.all([
    model.countDocuments(filter),
    model.find(filter).select('title episodeNumber').sort(dramaId ? { episodeNumber: 1 } : { title: 1, _id: 1 })
      .skip((page - 1) * limit).limit(limit).lean(),
  ]);
  const field = dramaId ? 'episodeId' : 'dramaId';
  const totals = await AdRevenue.aggregate([
    { $match: { day: range, [field]: { $in: records.map(record => record._id) } } },
    { $group: { _id: '$' + field, amountMinor: { $sum: '$amountMinor' },
      impressions: { $sum: '$impressions' }, days: { $addToSet: '$day' } } },
  ]);
  const byId = new Map(totals.map(row => [String(row._id), row]));
  const items = records.map(record => {
    const row = byId.get(String(record._id));
    return { ...record, amountMinor: row?.amountMinor ?? null, impressions: row?.impressions ?? null,
      days: row?.days.length ?? 0 };
  });
  return { total, items };
}

// Replace a single confirmed daily total so repeated submissions are idempotent.
async function recordAds({ day, episodeId, amountMinor, impressions }, recordedBy) {
  const date = new Date(day);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day || date > new Date()) {
    throw new ApiError('Choose a valid UTC day through today.', 400);
  }
  const episode = episodeId && await Episode.findById(episodeId).select('dramaId');
  if (episodeId && !episode) throw new ApiError('Episode not found.', 404);
  await AdRevenue.updateOne({ day: date, episodeId },
    { $set: { dramaId: episode?.dramaId ?? null, amountMinor, impressions, recordedBy } },
    { upsert: true, runValidators: true });
  return { saved: true };
}

module.exports = { earnings, adBreakdown, recordAds };
