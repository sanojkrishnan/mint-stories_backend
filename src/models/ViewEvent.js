const mongoose = require('mongoose');

const viewEventSchema = new mongoose.Schema({
  synthetic: Boolean,
  playbackId: { type: String, required: true, unique: true },
  episodeId: { type: mongoose.Schema.Types.ObjectId, required: true, ref: 'Episode' },
  dramaId: { type: mongoose.Schema.Types.ObjectId, required: true, ref: 'Drama' },
  categoryIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Category' }],
  viewerKey: { type: String, required: true },
  vipAtStart: Boolean,
  viewerType: { type: String, enum: ['guest', 'registered'], required: true },
  durationSeconds: { type: Number, required: true },
  activeSeconds: { type: Number, default: 0 },
  mediaSeconds: Number,
  uniqueSeconds: { type: Number, default: 0 },
  startedAt: { type: Date, required: true },
  lastReceivedAt: Date,
  qualifiedAt: Date,
  measuredAt: Date,
  replay: Boolean,
  completedAt: Date,
  expiresAt: { type: Date, expires: 0, required: true },
});

viewEventSchema.index({ startedAt: 1, episodeId: 1 });
viewEventSchema.index({ qualifiedAt: 1, dramaId: 1 }, { sparse: true });

module.exports = mongoose.model('ViewEvent', viewEventSchema);
