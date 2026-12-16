const mongoose = require('mongoose');

const episodeSchema = new mongoose.Schema({
  dramaId: { type: mongoose.Schema.Types.ObjectId, ref: 'Drama', required: true },
  episodeNumber: { type: Number, required: true },
  title: { type: String },
  thumbnailUrl: { type: String },
  qualities: { type: [String], default: undefined },
  hlsPath: { type: String },
  durationSeconds: { type: Number },
  isFree: { type: Boolean, required: true, default: true },
  status: { type: String, enum: ['processing', 'ready', 'hidden'], required: true, default: 'processing' },
});

episodeSchema.index({ dramaId: 1, episodeNumber: 1 }, { unique: true });

module.exports = mongoose.model('Episode', episodeSchema);
