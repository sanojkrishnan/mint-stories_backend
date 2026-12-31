const mongoose = require('mongoose');

const socialProgress = new mongoose.Schema({ day: String, ids: [String], count: Number, next: Date }, { _id: false });

const userSchema = new mongoose.Schema(
  {
    type: { type: String, enum: ['guest', 'registered'], required: true, default: 'guest' },
    email: { type: String, trim: true, lowercase: true },
    phone: { type: String, trim: true, match: /^\+[1-9]\d{7,14}$/, unique: true, sparse: true },
    revokedSessions: { type: [{ _id: false, sessionId: String, expiresAt: Date }], default: undefined },
    // Keep historical hashes excluded from reads until legacy data is retired.
    passwordHash: { type: String, select: false },
    sessionVersion: { type: Number, default: 0 },
    facebookId: { type: String, unique: true, sparse: true },
    googleId: { type: String, unique: true, sparse: true },
    coins: { type: Number, default: 0, min: 0 },
    pendingRewards: [{ taskId: String, title: String, coins: Number }],
    feedbackRewardedAt: Date,
    openedReleases: { type: [mongoose.Schema.Types.ObjectId], select: false, default: undefined },
    clearedThroughRelease: { type: mongoose.Schema.Types.ObjectId, select: false },
    renderedEpisodes: [mongoose.Schema.Types.ObjectId],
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
    dailyAds: [{ _id: false, cooldownUntil: Number, day: String, kind: String, transaction: String }],
    checkinCoins: Number,
    checkinDay: Number,
    rewardedVideos: [String],
    invitationDay: String,
    social: { video: socialProgress, follow: socialProgress, subscribe: socialProgress },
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
