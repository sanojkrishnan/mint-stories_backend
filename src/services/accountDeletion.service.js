const User = require('../models/User');
const { Claim, Invitation } = require('../models/RewardTask');
const { EpisodeLike, EpisodeShare } = require('../models/EpisodeSocial');
const { PushDevice } = require('../models/Release');
const { ApiError } = require('../middleware/errorHandler');
const offers = require('./offerHistory.service');

const related = [require('../models/EpisodeView'), require('../models/RefreshToken'), Claim, Invitation, EpisodeLike, EpisodeShare,
  PushDevice, require('../models/Favorite'), require('../models/WatchHistory'),
  require('../models/EpisodeProgress'), require('../models/SeriesQuality')];

// Keep the account disabled and its contact reserved until all cleanup completes.
async function finishDeletion(user) {
  await offers.remember(user, user.deletionInstallationHash);
  await Promise.all([
    ...related.map(model => model.deleteMany({ userId: user._id })),
  ]);
  await User.deleteOne({ _id: user._id, deletionPending: true });
}

// Verify the linked provider and pin its subject during the deletion update.
async function deleteAccount(viewer, { providerToken, installationId }) {
  if (!viewer.googleId && !viewer.facebookId) {
    throw new ApiError('Contact support to verify this account.', 409, 'NO_PROVIDER');
  }
  const field = viewer.googleId ? 'googleId' : 'facebookId';
  const verify = viewer.googleId ? require('./google.service') : require('./facebook.service');
  const identity = await verify(providerToken);
  if (identity[field] !== viewer[field]) throw new ApiError('Use the same account.', 400, 'ACCOUNT_MISMATCH');
  const pending = await User.findOneAndUpdate({
    _id: viewer._id, sessionVersion: viewer.sessionVersion, [field]: identity[field],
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
