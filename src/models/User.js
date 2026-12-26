const mongoose = require('mongoose');

const socialProgress = new mongoose.Schema({ day: String, count: Number, next: Date }, { _id: false });

const userSchema = new mongoose.Schema(
  {
    type: { type: String, enum: ['guest', 'registered'], required: true, default: 'guest' },
    email: { type: String, trim: true, lowercase: true },
    phone: { type: String, trim: true, match: /^\+[1-9]\d{7,14}$/, unique: true, sparse: true },
    revokedSessions: { type: [{ _id: false, sessionId: String, expiresAt: Date }], default: undefined },
    passwordHash: { type: String, select: false },
    sessionVersion: { type: Number, default: 0 },
    googleId: { type: String, unique: true, sparse: true },
    coins: { type: Number, default: 0, min: 0 },
    feedbackRewardedAt: Date,
    openedReleases: { type: [mongoose.Schema.Types.ObjectId], select: false, default: undefined },
    clearedThroughRelease: { type: mongoose.Schema.Types.ObjectId, select: false },
    startedEpisodes: [mongoose.Schema.Types.ObjectId],
    completedEpisodes: [mongoose.Schema.Types.ObjectId],
    vipStartedAt: Date,
    vipUntil: Date,
    registeredAt: Date,
    returningViewer: Boolean,
    installationHash: String,
    deletionPending: Boolean,
    mergeTarget: { type: mongoose.Schema.Types.ObjectId, select: false },
    mergedGuests: { type: [mongoose.Schema.Types.ObjectId], select: false, default: undefined },
    deletionInstallationHash: String,
    weeklyOfferUsedAt: Date,
    purchaseIds: { type: [String], default: undefined },
    previews: [mongoose.Schema.Types.ObjectId],
    unlocks: [mongoose.Schema.Types.ObjectId],
    checkinDate: String,
    checkinDay: Number,
    rewardedVideos: [String],
    invitationDay: String,
    social: { video: socialProgress, follow: socialProgress },
    completedTasks: [mongoose.Schema.Types.ObjectId],
    adReceipts: [{ transaction: String, episodeId: mongoose.Schema.Types.ObjectId }],
    displayName: { type: String },
    avatarUrl: { type: String },
  },
  { timestamps: true },
);

userSchema.index({ mergeTarget: 1 }, { sparse: true });
userSchema.index({ installationHash: 1 }, { sparse: true });
userSchema.index({ purchaseIds: 1 }, { unique: true, sparse: true });
userSchema.index({ email: 1 }, { unique: true, sparse: true });

module.exports = mongoose.model('User', userSchema);
