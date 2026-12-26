const User = require('../models/User');
const OtpCode = require('../models/OtpCode');
const { Claim, Invitation } = require('../models/RewardTask');
const { EpisodeLike, EpisodeShare, EpisodeComment } = require('../models/EpisodeSocial');
const { PushDevice } = require('../models/Release');
const { matches } = require('./password.service');
const { ApiError } = require('../middleware/errorHandler');
const offers = require('./offerHistory.service');

const related = [require('../models/EpisodeView'), require('../models/RefreshToken'), Claim, Invitation, EpisodeLike, EpisodeShare,
  EpisodeComment, PushDevice, require('../models/Favorite'), require('../models/WatchHistory'),
  require('../models/EpisodeProgress'), require('../models/SeriesQuality')];

// Keep the account disabled and its contact reserved until all cleanup completes.
async function finishDeletion(user) {
  await offers.remember(user, user.deletionInstallationHash);
  const contacts = [user.email, user.phone].filter(Boolean);
  await Promise.all([
    ...related.map(model => model.deleteMany({ userId: user._id })),
    OtpCode.deleteMany({ email: { $in: contacts.flatMap(value => [value, 'password:' + value]) } }),
  ]);
  await User.deleteOne({ _id: user._id, deletionPending: true });
}

// Recheck the password and version before accepting an irreversible request.
async function deleteAccount(viewer, { currentPassword, installationId }) {
  const account = await User.findOne({ _id: viewer._id, type: 'registered' }).select('+passwordHash');
  if (!account || !await matches(currentPassword, account.passwordHash)) {
    throw new ApiError('Current password is incorrect.', 400, 'INVALID_PASSWORD');
  }
  const pending = await User.findOneAndUpdate({
    _id: viewer._id, sessionVersion: viewer.sessionVersion, passwordHash: account.passwordHash,
    deletionPending: { $ne: true },
  }, {
    $set: { deletionPending: true, deletionInstallationHash: offers.installationHash(installationId) },
    $inc: { sessionVersion: 1 },
  }, { returnDocument: 'after' });
  if (!pending) throw new ApiError('Account changed. Sign in again.', 409, 'SESSION_CHANGED');
  await finishDeletion(pending);
}

// Resume interrupted requests on server startup, including standalone MongoDB deployments.
async function resumeDeletions() {
  for await (const account of User.find({ deletionPending: true, mergeTarget: { $exists: false } }).cursor()) await finishDeletion(account);
}

module.exports = { deleteAccount, resumeDeletions };
