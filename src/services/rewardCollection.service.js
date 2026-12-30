const User = require('../models/User');
const { ApiError } = require('../middleware/errorHandler');

// Snapshot the offer when earned, before an administrator can change its price.
function pendingReward(task, taskId = task._id) {
  return { taskId: String(taskId), title: task.title, coins: task.coins };
}

// Remove the viewer's receipt and pay its original value in one conditional write.
async function collect(user, { rewardId }) {
  const reward = user.pendingRewards.id(rewardId);
  const unavailable = new ApiError('Reward already claimed or unavailable.', 409, 'REWARD_UNAVAILABLE');
  if (!reward) throw unavailable;
  const result = await User.findOneAndUpdate({
    _id: user._id, deletionPending: { $ne: true }, 'pendingRewards._id': reward._id,
  }, {
    $pull: { pendingRewards: { _id: reward._id } }, $inc: { coins: reward.coins },
  }, { returnDocument: 'after', projection: { coins: 1 } });
  if (!result) throw unavailable;
  return { coins: reward.coins, balance: result.coins };
}

module.exports = { pendingReward, collect };
