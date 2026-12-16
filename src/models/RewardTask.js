const mongoose = require('mongoose');

const task = new mongoose.Schema({
  title: { type: String, required: true },
  kind: { type: String, enum: ['manual', 'ad'], required: true },
  url: String,
  coins: { type: Number, min: 1, required: true },
  active: { type: Boolean, default: true },
}, { timestamps: true });

const claim = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  taskId: { type: mongoose.Schema.Types.ObjectId, ref: 'RewardTask', required: true },
  proof: String,
  coins: Number,
  status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending' },
}, { timestamps: true });
claim.index({ userId: 1, taskId: 1 }, { unique: true });

exports.Task = mongoose.model('RewardTask', task);
exports.Claim = mongoose.model('RewardClaim', claim);
