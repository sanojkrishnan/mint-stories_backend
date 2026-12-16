const mongoose = require('mongoose');

const amount = { type: Number, required: true, validate: Number.isSafeInteger };
const schema = new mongoose.Schema({
  dramaId: { type: mongoose.Schema.Types.ObjectId, ref: 'Drama', required: true },
  day: { type: Date, required: true },
  currency: { type: String, required: true, match: /^[A-Z]{3}$/ },
  freeMinor: amount,
  paidMinor: amount,
  verifiedAt: Date,
});

schema.index({ dramaId: 1, day: 1, currency: 1 }, { unique: true });
module.exports = mongoose.model('SeriesRevenue', schema);
