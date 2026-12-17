const mongoose = require('mongoose');

const userSchema = new mongoose.Schema(
  {
    type: { type: String, enum: ['guest', 'registered'], required: true, default: 'guest' },
    email: { type: String, trim: true, lowercase: true },
    phone: { type: String, unique: true, sparse: true },
    passwordHash: { type: String, select: false },
    sessionVersion: { type: Number, default: 0 },
    googleId: { type: String, unique: true, sparse: true },
    coins: { type: Number, default: 0, min: 0 },
    previews: [mongoose.Schema.Types.ObjectId],
    unlocks: [mongoose.Schema.Types.ObjectId],
    completedTasks: [mongoose.Schema.Types.ObjectId],
    adReceipts: [{ transaction: String, episodeId: mongoose.Schema.Types.ObjectId }],
    displayName: { type: String },
    avatarUrl: { type: String },
  },
  { timestamps: true },
);

userSchema.index({ email: 1 }, { unique: true, sparse: true });

module.exports = mongoose.model('User', userSchema);
