const mongoose = require('mongoose');

const task = new mongoose.Schema({
  builtin: { type: String, immutable: true },
  title: { type: String, required: true },
  kind: { type: String, enum: ['manual', 'ad', 'checkin'], required: true },
  url: String,
  coins: { type: Number, min: 1, required: true },
  active: { type: Boolean, default: true },
}, { timestamps: true });

require('./adminSearch').addSearchFields(task, ['title', 'url'], { _id: 1 });

const claim = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  taskId: { type: mongoose.Schema.Types.ObjectId, ref: 'RewardTask', required: true },
  proof: String,
  coins: Number,
  status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending' },
}, { timestamps: true });
// Keep the existing unique index for one-time claims on deployed databases.
const invitation = claim.clone();
invitation.add({ day: { type: String, required: true } });
invitation.index({ userId: 1, taskId: 1, day: 1 }, { unique: true });
exports.Invitation = mongoose.model('InvitationClaim', invitation);
claim.index({ userId: 1, taskId: 1 }, { unique: true });

exports.Task = mongoose.model('RewardTask', task);
exports.Claim = mongoose.model('RewardClaim', claim);
