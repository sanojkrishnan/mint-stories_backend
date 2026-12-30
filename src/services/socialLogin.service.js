const { ApiError } = require('../middleware/errorHandler');
const offers = require('./offerHistory.service');
const { signupCoins } = require('../config/rewards');

// Match an immutable provider subject before merging any guest activity.
module.exports = function createSocialLogin({ UserModel, RefreshTokenModel, OfferHistoryModel, clock, issueTokenPair }) {
  // Upgrade a guest once, or move guest activity to an existing member.
  return async function socialLogin(guest, { provider, token }) {
    if (guest.type !== 'guest') throw new ApiError('Sign out first.', 409, 'SESSION_CHANGED');
    const google = provider === 'google';
    const identity = await (google ? require('./google.service') : require('./facebook.service'))(token);
    const field = google ? 'googleId' : 'facebookId';
    await UserModel.init();
    let member = await UserModel.findOne({ [field]: identity[field] });
    if (!member && google) {
      member = await UserModel.findOne({ email: identity.email });
      if (member) {
        // Only Google-controlled Gmail addresses can safely link by email alone.
        if (member.googleId || !identity.email.endsWith('@gmail.com') || member.deletionPending) {
          throw new ApiError('Contact support to link your existing account.', 409, 'ACCOUNT_MISMATCH');
        }
        member = await UserModel.findOneAndUpdate({
          _id: member._id, email: identity.email, type: 'registered',
          googleId: { $exists: false }, deletionPending: { $ne: true },
        }, { $set: { googleId: identity.googleId } }, { returnDocument: 'after' });
        if (!member) throw new ApiError('Account changed. Try again.', 409, 'SESSION_CHANGED');
      }
    }
    if (member) {
      await require('./guestMerge.service').mergeGuest(guest, member);
      return issueTokenPair(member);
    }
    const returningViewer = await offers.returningViewer({
      ...identity, installationHash: guest.installationHash,
    }, OfferHistoryModel);
    const user = await UserModel.findOneAndUpdate({
      _id: guest._id, type: 'guest', deletionPending: { $ne: true },
    }, {
      $set: { ...identity, type: 'registered', registeredAt: clock(), returningViewer },
      $inc: { sessionVersion: 1, coins: returningViewer ? 0 : signupCoins },
    }, { returnDocument: 'after' });
    if (!user) throw new ApiError('Account changed. Try again.', 409, 'SESSION_CHANGED');
    await RefreshTokenModel.deleteMany({ userId: guest._id, sessionVersion: 0 });
    return issueTokenPair(user);
  };
};
