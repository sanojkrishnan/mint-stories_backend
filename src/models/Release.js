const mongoose = require('mongoose');

const release = new mongoose.Schema({
  source: { type: String, unique: true, required: true },
  dramaId: { type: mongoose.Schema.Types.ObjectId, ref: 'Drama', required: true },
  episodeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Episode' },
}, { timestamps: true });
release.index({ createdAt: -1 });
release.index({ dramaId: 1, createdAt: -1 });

const device = new mongoose.Schema({
  token: { type: String, unique: true, required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, required: true },
}, { timestamps: true });

exports.Release = mongoose.model('Release', release);
exports.PushDevice = mongoose.model('PushDevice', device);
