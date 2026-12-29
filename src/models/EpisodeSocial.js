const mongoose = require('mongoose');

const references = {
  episodeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Episode', required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
};
const like = new mongoose.Schema(references);
like.index({ episodeId: 1, userId: 1 }, { unique: true });

const share = new mongoose.Schema({
  ...references,
  day: { type: Date, required: true },
  createdAt: { type: Date, default: Date.now, expires: 7 * 86400 },
});
share.index({ episodeId: 1, userId: 1, day: 1 }, { unique: true });

module.exports = {
  EpisodeLike: mongoose.model('EpisodeLike', like),
  EpisodeShare: mongoose.model('EpisodeShare', share),
};
