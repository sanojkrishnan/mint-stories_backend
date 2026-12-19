const mongoose = require('mongoose');

// Keep the first qualifying session after temporary analytics events expire.
const episodeView = new mongoose.Schema({
  _id: String,
  userId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  playbackId: { type: String, required: true },
}, { versionKey: false });

module.exports = mongoose.model('EpisodeView', episodeView);
