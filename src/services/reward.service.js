const User = require('../models/User');
const Drama = require('../models/Drama');
const Episode = require('../models/Episode');
const { Task, Claim, Invitation } = require('../models/RewardTask');
const { ApiError } = require('../middleware/errorHandler');
const builtin = require('./builtinRewards.service');
const { products, productsFor, isVip } = require('./purchase.service');

// Direct check-in is reserved for ad-free members.
exports.checkin = async function checkin(user) {
  if (!isVip(user)) throw new ApiError('Watch one ad to check in.', 403, 'AD_REQUIRED');
  return builtin.checkin(user);
};

const price = Number(process.env.EPISODE_COINS || 10);
if (!Number.isSafeInteger(price) || price < 1) throw new Error('Invalid EPISODE_COINS');
const ads = process.env.EPISODE_ADS === '2' ? 2 : 1;

// Check publication before consuming a preview or applying a payment.
async function checkEpisode(user, episodeId, episode) {
  const item = episode || await Episode.findOne({ _id: episodeId, status: 'ready' });
  if (!item?.hlsPath || !await Drama.exists({ _id: item.dramaId, status: 'published' })) {
    throw new ApiError('Episode unavailable.', 404, 'EPISODE_NOT_READY');
  }
  if (item.episodeNumber > 1 && !await Episode.exists({
    dramaId: item.dramaId, episodeNumber: item.episodeNumber - 1, _id: { $in: user.completedEpisodes },
  })) throw new ApiError('Finish episode ' + (item.episodeNumber - 1) + ' first.', 403, 'PREVIOUS_EPISODE_REQUIRED');
  return item.episodeNumber <= 5 || isVip(user) || user.unlocks.includes(item._id);
}

// Count only distinct guest grants, even with simultaneous requests.
exports.authorizePlayback = async function authorizePlayback(user, episode) {
  const included = await checkEpisode(user, episode._id, episode);
  if (user.type === 'guest') {
    const result = await User.updateOne({
      _id: user._id, type: 'guest',
      $or: [{ previews: episode._id }, { 'previews.9': { $exists: false } }],
    }, { $addToSet: { previews: episode._id } });
    if (!result.matchedCount) throw new ApiError('Sign in after ten previews.', 403, 'GUEST_LIMIT');
  } else if (!included) {
    throw new ApiError('Unlock this episode.', 403, 'UNLOCK_REQUIRED');
  }
};

// Charge once and grant permanent playback in the same atomic write.
exports.unlock = async function unlock(user, { episodeId }) {
  if (await checkEpisode(user, episodeId)) return { unlocked: true };
  const result = await User.updateOne({
    _id: user._id, type: 'registered', coins: { $gte: price }, unlocks: { $ne: episodeId },
  }, { $inc: { coins: -price }, $addToSet: { unlocks: episodeId } });
  if (!result.matchedCount && !await User.exists({ _id: user._id, unlocks: episodeId })) {
    throw new ApiError('Earn more Mint Coins or watch an ad.', 409, 'LOW_BALANCE');
  }
  return { unlocked: true };
};

// Return only selectable numbers without charging coins or consuming guest previews.
exports.episodeAccess = async function episodeAccess(user, body, { id: dramaId }) {
  if (!await Drama.exists({ _id: dramaId, status: 'published' })) {
    throw new ApiError('Drama was not found.', 404, 'DRAMA_NOT_FOUND');
  }
  const completed = await Episode.distinct('episodeNumber', {
    dramaId, _id: { $in: user.completedEpisodes },
  });
  const eligible = await Episode.distinct('episodeNumber', {
    dramaId, status: 'ready', hlsPath: { $type: 'string', $ne: '' },
    episodeNumber: { $in: [1, ...completed.map(number => number + 1)] },
  });
  return eligible.sort((left, right) => left - right);
};

// Let guests preview only the available passes before signing in.
exports.vipOffers = async function vipOffers(user) {
  if (user.type === 'registered') return exports.list(user);
  return { products: products.filter(product => product.days) };
};

// Return only this viewer's progress and available tasks.
exports.list = async function list(user) {
  const tasks = await Task.find({ active: true, _id: { $nin: user.completedTasks } }).lean();
  const pending = await Claim.distinct('taskId', { userId: user._id, status: 'pending' });
  const invite = await Invitation.findOne({ userId: user._id, day: builtin.today() });
  if (invite?.status === 'pending') pending.push(invite.taskId);
  const visible = tasks.filter(task => (!isVip(user) || task.kind !== 'ad') &&
    (task.builtin !== 'invite' || invite?.status !== 'approved'));
  return { products: productsFor(user), vipUntil: isVip(user) ? user.vipUntil : null, purchaseCount: user.purchaseIds?.length || 0,
    userId: user.id, coins: user.coins, price, ads, ...builtin.walletTasks(user, visible), pending,
    unlocks: user.unlocks, watched: user.adReceipts.map(receipt => receipt.episodeId) };
};

// Preserve the advertised payout while proof awaits review.
exports.submit = async function submit(user, { taskId, proof }) {
  const task = await Task.findOne({ _id: taskId, active: true, kind: 'manual' });
  if (!task || user.completedTasks.includes(taskId)) throw new ApiError('Task unavailable.', 409);
  const daily = task.builtin === 'invite';
  const model = daily ? Invitation : Claim;
  const scope = daily ? { day: builtin.today() } : {};
  return model.findOneAndUpdate({ userId: user._id, taskId, ...scope, status: 'rejected' },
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
  const filter = { _id: claimId, status: { $in: ['pending', status] } };
  const update = { $set: { status } };
  const options = { returnDocument: 'after' };
  const claim = await Claim.findOneAndUpdate(filter, update, options)
    || await Invitation.findOneAndUpdate(filter, update, options);
  if (!claim) throw new ApiError('Review unavailable.', 409);
  if (approve) await credit(claim.userId, claim.day ? claim._id : claim.taskId, claim.coins);
  return claim;
};

// Accept only signed provider completions, never a mobile completion flag.
exports.rewardAd = async function rewardAd({ userId, kind, id, transaction }) {
  const user = await User.findOne({ _id: userId, type: 'registered' });
  if (!user) return;
  if (kind === 'checkin') {
    if (id !== builtin.today()) return;
    try { await builtin.checkin(user); }
    catch (error) { if (error.code !== 'ALREADY_CHECKED_IN') throw error; }
    return;
  }
  if (kind === 'task') {
    const task = await Task.findOne({ _id: id, active: true, kind: 'ad' });
    if (task?.builtin === 'video') return builtin.rewardVideo(userId, transaction, task.coins);
    if (task) await credit(userId, task._id, task.coins);
    return;
  }
  if (kind !== 'episode' || await checkEpisode(user, id)) return;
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
  const queues = await Promise.all([Claim, Invitation].map(model =>
    model.find({ status: 'pending' }).sort('createdAt').limit(50).populate('taskId', 'title')));
  const claims = queues.flat().sort((left, right) => left.createdAt - right.createdAt).slice(0, 50);
  return { tasks: await Task.find().sort({ _id: 1 }), claims };
};

// Publish a new offer to registered viewers.
exports.create = async function create(admin, body) {
  return Task.create(body);
};

// Adjust future payouts or pause an offer.
exports.edit = async function edit(admin, body, params) {
  if (Object.keys(body).some(key => key !== 'coins') && await Task.exists({ _id: params.id, builtin: { $exists: true } })) {
    throw new ApiError('Only the coin amount can change for this reward.', 400, 'FIXED_REWARD');
  }
  const task = await Task.findByIdAndUpdate(params.id, { $set: body }, { new: true, runValidators: true });
  if (!task) throw new ApiError('Task unavailable.', 404);
  return task;
};
