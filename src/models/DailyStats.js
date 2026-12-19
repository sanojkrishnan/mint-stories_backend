const mongoose = require('mongoose');

const counts = {
  starts: Number,
  views: Number,
  viewers: Number,
  watchSeconds: Number,
  completions: Number,
};
const breakdown = new mongoose.Schema({
  ...counts,
  scopeId: mongoose.Schema.Types.ObjectId,
  dramaId: mongoose.Schema.Types.ObjectId,
  reached: Number,
  vipViewers: Number,
  unknownViewers: Number,
}, { _id: false });

// Keep the entire day's reporting snapshot atomic.
const dailyStatsSchema = new mongoose.Schema({
  day: { type: Date, required: true, unique: true },
  ...counts,
  dramas: [breakdown],
  episodes: [breakdown],
  categories: [breakdown],
  refreshedAt: Date,
  finalizedAt: Date,
  // Preserve real totals for cleanup after raw playback sessions expire.
  withoutSeedViews: { type: mongoose.Schema.Types.Mixed, select: false },
});

module.exports = mongoose.model('DailyStats', dailyStatsSchema, 'dailyStats');
