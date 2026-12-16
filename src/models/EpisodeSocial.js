const mongoose = require('mongoose');

const references = {
  episodeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Episode', required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
};
const like = new mongoose.Schema(references);
like.index({ episodeId: 1, userId: 1 }, { unique: true });

const comment = new mongoose.Schema({
  ...references,
  text: { type: String, trim: true, required: true, maxlength: 500 },
  createdAt: { type: Date, default: Date.now },
});
comment.index({ episodeId: 1, _id: -1 });

module.exports = {
  EpisodeLike: mongoose.model('EpisodeLike', like),
  EpisodeComment: mongoose.model('EpisodeComment', comment),
};
