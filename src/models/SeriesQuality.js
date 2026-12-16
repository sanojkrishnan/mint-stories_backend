const mongoose = require('mongoose');
const { qualities } = require('../config/videoQuality');

const schema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  dramaId: { type: mongoose.Schema.Types.ObjectId, ref: 'Drama', required: true },
  quality: { type: String, enum: qualities, required: true },
});

schema.index({ userId: 1, dramaId: 1 }, { unique: true });

module.exports = mongoose.model('SeriesQuality', schema);
