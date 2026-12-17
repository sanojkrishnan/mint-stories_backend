const User = require('../models/User');
const Drama = require('../models/Drama');
const Episode = require('../models/Episode');
const { Task, Claim } = require('../models/RewardTask');
const { ApiError } = require('../middleware/errorHandler');

const price = Number(process.env.EPISODE_COINS || 10);
if (!Number.isSafeInteger(price) || price < 1) throw new Error('Invalid EPISODE_COINS');
const ads = process.env.EPISODE_ADS === '2' ? 2 : 1;

// Check publication before consuming a preview or applying a payment.
async function checkEpisode(episodeId, episode) {
  const item = episode || await Episode.findOne({ _id: episodeId, status: 'ready' });
  if (!item?.hlsPath || !await Drama.exists({ _id: item.dramaId, status: 'published' })) {
    throw new ApiError('Episode unavailable.', 404, 'EPISODE_NOT_READY');
  }
}

// Count only distinct guest grants, even with simultaneous requests.
exports.authorizePlayback = async function authorizePlayback(user, episode) {
  await checkEpisode(episode._id, episode);
  if (user.type === 'guest') {
    const result = await User.updateOne({
      _id: user._id, type: 'guest',
      $or: [{ previews: episode._id }, { 'previews.9': { $exists: false } }],
    }, { $addToSet: { previews: episode._id } });
    if (!result.matchedCount) throw new ApiError('Sign in after ten previews.', 403, 'GUEST_LIMIT');
  } else if (!user.unlocks.includes(episode._id)) {
    throw new ApiError('Unlock this episode.', 403, 'UNLOCK_REQUIRED');
  }
};

// Charge once and grant permanent playback in the same atomic write.
exports.unlock = async function unlock(user, { episodeId }) {
  await checkEpisode(episodeId);
  const result = await User.updateOne({
    _id: user._id, type: 'registered', coins: { $gte: price }, unlocks: { $ne: episodeId },
  }, { $inc: { coins: -price }, $addToSet: { unlocks: episodeId } });
  if (!result.matchedCount && !await User.exists({ _id: user._id, unlocks: episodeId })) {
    throw new ApiError('Earn more Mint Coins or watch an ad.', 409, 'LOW_BALANCE');
  }
  return { unlocked: true };
};

// Return only this viewer's progress and available tasks.
exports.list = async function list(user) {
  const tasks = await Task.find({ active: true, _id: { $nin: user.completedTasks } }).lean();
  const pending = await Claim.distinct('taskId', { userId: user._id, status: 'pending' });
  return { userId: user.id, coins: user.coins, price, ads, tasks, pending,
    unlocks: user.unlocks, watched: user.adReceipts.map(receipt => receipt.episodeId) };
};

// Preserve the advertised payout while proof awaits review.
exports.submit = async function submit(user, { taskId, proof }) {
  const task = await Task.findOne({ _id: taskId, active: true, kind: 'manual' });
  if (!task || user.completedTasks.includes(taskId)) throw new ApiError('Task unavailable.', 409);
  return Claim.findOneAndUpdate({ userId: user._id, taskId, status: 'rejected' },
    { $set: { proof, coins: task.coins, status: 'pending' } }, { upsert: true, new: true });
};

// Apply a task once even if a callback or approval is retried.
async function credit(userId, taskId, coins) {
  await User.updateOne({ _id: userId, type: 'registered', completedTasks: { $ne: taskId } },
    { $addToSet: { completedTasks: taskId }, $inc: { coins } });
}

// Retry interrupted credits without reversing another reviewer's decision.
exports.review = async function review(admin, { claimId, approve }) {
  const status = approve ? 'approved' : 'rejected';
  const claim = await Claim.findOneAndUpdate({ _id: claimId, status: { $in: ['pending', status] } },
    { $set: { status } }, { new: true });
  if (!claim) throw new ApiError('Review unavailable.', 409);
  if (approve) await credit(claim.userId, claim.taskId, claim.coins);
  return claim;
};

// Accept only signed provider completions, never a mobile completion flag.
exports.rewardAd = async function rewardAd({ userId, kind, id, transaction }) {
  if (kind === 'task') {
    const task = await Task.findOne({ _id: id, active: true, kind: 'ad' });
    if (task) await credit(userId, task._id, task.coins);
    return;
  }
  await checkEpisode(id);
  const viewer = await User.findOneAndUpdate({
    _id: userId, type: 'registered', unlocks: { $ne: id }, 'adReceipts.transaction': { $ne: transaction },
  }, { $push: { adReceipts: { transaction, episodeId: id } } }, { new: true })
    || await User.findById(userId);
  if (viewer?.adReceipts.filter(receipt => String(receipt.episodeId) === id).length >= ads) {
    await User.updateOne({ _id: userId, type: 'registered' }, { $addToSet: { unlocks: id } });
  }
};

// Load the oldest pending submissions first.
exports.dashboard = async function dashboard() {
  return { tasks: await Task.find().sort('-createdAt'),
    claims: await Claim.find({ status: 'pending' }).sort('createdAt').limit(50).populate('taskId', 'title') };
};

// Publish a new offer to registered viewers.
exports.create = async function create(admin, body) {
  return Task.create(body);
};

// Adjust future payouts or pause an offer.
exports.edit = async function edit(admin, body, params) {
  const task = await Task.findByIdAndUpdate(params.id, { $set: body }, { new: true, runValidators: true });
  if (!task) throw new ApiError('Task unavailable.', 404);
  return task;
};
