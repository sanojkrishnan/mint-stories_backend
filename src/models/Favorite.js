const mongoose = require('mongoose');

const favoriteSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  dramaId: { type: mongoose.Schema.Types.ObjectId, ref: 'Drama', required: true },
  removedAt: Date,
  createdAt: { type: Date, required: true, default: Date.now },
});

favoriteSchema.index({ dramaId: 1 });
favoriteSchema.index({ userId: 1, dramaId: 1 }, { unique: true });

module.exports = mongoose.model('Favorite', favoriteSchema);
