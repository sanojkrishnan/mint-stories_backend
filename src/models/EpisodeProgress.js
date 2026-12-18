const mongoose = require('mongoose');

// Keep resumable coverage separate from daily analytics identities.
const progressSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, required: true },
  episodeId: { type: mongoose.Schema.Types.ObjectId, required: true },
  playbackId: { type: String, required: true, unique: true },
  seconds: Number,
  ranges: [[Number]],
  expiresAt: { type: Date, expires: 0 },
});
progressSchema.index({ userId: 1, episodeId: 1 });

module.exports = mongoose.model('EpisodeProgress', progressSchema);
