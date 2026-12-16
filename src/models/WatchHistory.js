const mongoose = require('mongoose');

const watchHistorySchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  dramaId: { type: mongoose.Schema.Types.ObjectId, ref: 'Drama', required: true },
  lastEpisodeNumber: { type: Number },
  positionSeconds: { type: Number },
  updatedAt: { type: Date, required: true, default: Date.now },
});

watchHistorySchema.index({ userId: 1, dramaId: 1 }, { unique: true });

module.exports = mongoose.model('WatchHistory', watchHistorySchema);
