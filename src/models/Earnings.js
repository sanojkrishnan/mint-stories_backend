const mongoose = require('mongoose');
const { ObjectId } = mongoose.Schema.Types;

const receipt = new mongoose.Schema({
  _id: String,
  buyer: { type: String, required: true },
  purchasedAt: { type: Date, required: true, index: true },
  product: { type: String, required: true },
  coins: { type: Number, required: true },
  currency: String,
  amountMinor: { type: Number, validate: Number.isSafeInteger },
});

const ad = new mongoose.Schema({
  day: { type: Date, required: true, index: true },
  episodeId: { type: ObjectId, ref: 'Episode', default: null },
  dramaId: { type: ObjectId, ref: 'Drama', default: null },
  amountMinor: { type: Number, required: true, validate: Number.isSafeInteger },
  impressions: { type: Number, required: true, min: 0, validate: Number.isSafeInteger },
  recordedBy: { type: ObjectId, ref: 'AdminUser', required: true },
}, { timestamps: true });

ad.index({ episodeId: 1, day: 1 }, { unique: true });
ad.index({ dramaId: 1, day: 1 });
exports.StoreReceipt = mongoose.model('StoreReceipt', receipt);
exports.AdRevenue = mongoose.model('AdRevenue', ad);
