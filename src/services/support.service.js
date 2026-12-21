const User = require('../models/User');
const { feedbackCoins } = require('../config/rewards');

// Keep the private feedback reward independent of editable tasks and public reviews.
exports.feedbackReward = function feedbackReward(user) {
  return user.type === 'registered' && !user.feedbackRewardedAt ? feedbackCoins : 0;
};

const SupportMessage = require('../models/SupportMessage');

// Store only the information the viewer explicitly entered.
exports.submit = async function submit({ kind, message, replyEmail }, user) {
  await SupportMessage.create({ kind, message, replyEmail });
  if (kind !== 'feedback' || !exports.feedbackReward(user)) return { coinsAwarded: 0 };
  const result = await User.updateOne({
    _id: user._id, type: 'registered', feedbackRewardedAt: null, deletionPending: { $ne: true },
  }, { $set: { feedbackRewardedAt: new Date() }, $inc: { coins: feedbackCoins } });
  return { coinsAwarded: result.modifiedCount ? feedbackCoins : 0 };
};

// Keep pagination stable as new messages arrive.
exports.inbox = async function inbox(before) {
  const rows = await SupportMessage.find(before ? { _id: { $lt: before } } : {})
    .sort({ _id: -1 }).limit(21).lean();
  const items = rows.slice(0, 20);
  return { items, next: rows.length > 20 ? items.at(-1)._id : null };
};
