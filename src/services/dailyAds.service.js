const User = require('../models/User');
const { dailyVideos, bonusMax, checkinAds, episodeLimit } = require('../config/rewards');
const { pendingReward } = require('./rewardCollection.service');
const cooldownMs = 30_000;
const limits = { task: dailyVideos, checkin: checkinAds, episode: episodeLimit };

// Use the server date for every counter, including the first request after midnight.
function usage(user, kind, day) {
  const count = (user.dailyAds || []).filter(item => item.kind === kind && item.day === day).length;
  return { count, limit: limits[kind] };
}

// Check transaction uniqueness and the daily quota in the same write as the grant.
async function record(user, kind, transaction, day, target) {
  const filter = {
    _id: user._id, deletionPending: { $ne: true },
    rewardedVideos: { $ne: transaction }, 'adReceipts.transaction': { $ne: transaction },
    $expr: { $lt: [{ $size: { $filter: {
      input: { $ifNull: ['$dailyAds', []] },
      cond: { $and: [{ $eq: ['$$this.day', day] }, { $eq: ['$$this.kind', kind] }] },
    } } }, limits[kind]] },
  };
  const push = { dailyAds: { day, kind, transaction, cooldownUntil: Date.now() + cooldownMs } };
  if (kind === 'episode') {
    filter.unlocks = { $ne: target };
    push.adReceipts = { transaction, episodeId: target };
  } else {
    push.rewardedVideos = transaction;
    if (kind === 'checkin') {
      if (user.checkinDate !== day || !user.checkinCoins) return;
      filter.checkinDate = day;
      push.pendingRewards = pendingReward({ title: 'Check-in bonus', coins: user.checkinCoins }, 'checkin');
    } else {
      push.pendingRewards = pendingReward({ title: target.title, coins: Math.min(bonusMax, target.coins) }, target._id);
    }
  }
  if (user.dailyAds?.some(item => item.day < day)) {
    await User.updateOne({ _id: user._id }, { $pull: { dailyAds: { day: { $lt: day } } } });
  }
  return User.findOneAndUpdate(filter, { $push: push }, { returnDocument: 'after' });
}

module.exports = { usage, record };
