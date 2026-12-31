const { pendingReward } = require('./rewardCollection.service');
const { adminSearch } = require('./catalogueSearch.service');
const User = require('../models/User');
const Drama = require('../models/Drama');
const Episode = require('../models/Episode');
const { Task, Invitation } = require('../models/RewardTask');
const { ApiError } = require('../middleware/errorHandler');
const { feedbackReward } = require('./support.service');
const builtin = require('./builtinRewards.service');
const social = require('./socialRewards.service');
const { isVip } = require('./purchase.service');

const daily = require('./dailyAds.service');
exports.checkin = builtin.checkin;

const { environment } = require('../config/env');
const { price, maxFreeEpisodes } = require('../config/rewards');
const ads = environment.episodeAds;

// Only published, playable inventory contributes to the series allowance.
function playableEpisodes(dramaId) {
  return { dramaId, status: 'ready', episodeNumber: { $gte: 1 }, hlsPath: { $type: 'string', $ne: '' } };
}

// Stop counting once the free third reaches the ten-episode cap.
async function freeEpisodeLimit(dramaId) {
  const total = await Episode.countDocuments(playableEpisodes(dramaId)).limit(maxFreeEpisodes * 3);
  return total ? Math.max(1, Math.min(maxFreeEpisodes, Math.floor(total / 3))) : 0;
}

// Preserve eligibility for viewers who finished episodes before starts were recorded.
function startedIds(user) {
  return [...(user.startedEpisodes ?? []), ...user.completedEpisodes];
}

// A short series may require a playback grant as early as episode one.
exports.recordStart = async function recordStart(user, episode) {
  if (user.startedEpisodes?.includes(episode._id)) return;
  await User.updateOne({ _id: user._id }, { $addToSet: { startedEpisodes: episode._id } });
};

// Check publication before granting access or applying a payment.
async function checkEpisode(user, episodeId, episode) {
  const item = episode || await Episode.findOne({ _id: episodeId, status: 'ready' });
  const valid = item?.hlsPath && item.status === 'ready' && Number.isInteger(item.episodeNumber) && item.episodeNumber >= 1;
  const drama = valid && await Drama.findOne({ _id: item.dramaId, status: 'published' }).select('categoryIds').lean();
  if (!drama) {
    throw new ApiError('Episode unavailable.', 404, 'EPISODE_NOT_READY');
  }
  if (item.episodeNumber === 1 || user.unlocks.includes(item._id)) return drama;
  if (item.episodeNumber <= maxFreeEpisodes && item.episodeNumber <= await freeEpisodeLimit(item.dramaId)) return drama;
  if (!await Episode.exists({
    dramaId: item.dramaId, episodeNumber: item.episodeNumber - 1, _id: { $in: startedIds(user) },
  })) throw new ApiError('Start episode ' + (item.episodeNumber - 1) + ' first.', 403, 'PREVIOUS_EPISODE_REQUIRED');
  return isVip(user) ? drama : null;
}

// Apply the same per-series allowance to guests and registered viewers.
exports.authorizePlayback = async function authorizePlayback(user, episode) {
  const drama = await checkEpisode(user, episode._id, episode);
  if (!drama) {
    throw new ApiError('Unlock this episode.', 403, 'UNLOCK_REQUIRED');
  }
  return drama;
};

// Charge once and grant permanent playback in the same atomic write.
exports.unlock = async function unlock(user, { episodeId }) {
  if (await checkEpisode(user, episodeId)) return { unlocked: true, coinsSpent: 0 };
  const result = await User.updateOne({
    _id: user._id, deletionPending: { $ne: true }, coins: { $gte: price }, unlocks: { $ne: episodeId },
  }, { $inc: { coins: -price }, $addToSet: { unlocks: episodeId } });
  if (!result.matchedCount && !await User.exists({ _id: user._id, unlocks: episodeId })) {
    throw new ApiError('Earn more Mint Coins or watch an ad.', 409, 'LOW_BALANCE');
  }
  return { unlocked: true, coinsSpent: result.modifiedCount ? price : 0 };
};

// Return only selectable numbers without charging coins.
exports.episodeAccess = async function episodeAccess(user, { id: dramaId }) {
  if (!await Drama.exists({ _id: dramaId, status: 'published' })) {
    throw new ApiError('Drama was not found.', 404, 'DRAMA_NOT_FOUND');
  }
  const ids = startedIds(user);
  const [freeEpisodes, started] = await Promise.all([
    freeEpisodeLimit(dramaId),
    ids.length ? Episode.distinct('episodeNumber', { dramaId, _id: { $in: ids } }) : [],
  ]);
  const episodes = await Episode.find({
    ...playableEpisodes(dramaId),
    $or: [{ episodeNumber: { $gte: 1, $lte: freeEpisodes } }, { _id: { $in: user.unlocks } },
      { episodeNumber: { $in: started.map(number => number + 1) } }],
  }).select('episodeNumber').sort({ episodeNumber: 1 }).lean();
  const eligible = episodes.map(item => item.episodeNumber);
  const requiresUnlock = !isVip(user)
    ? episodes.filter(item => item.episodeNumber > freeEpisodes && !user.unlocks.includes(item._id))
      .map(item => item.episodeNumber)
    : [];
  return { eligible, requiresUnlock, freeEpisodes };
};

// Let guests preview only the available passes before signing in.
exports.vipOffers = async function vipOffers(user) {
  if (user.type === 'registered') return exports.list(user);
  return { products: social.catalogue(await social.settings(), user).filter(product => product.days) };
};

// Honor invitations recorded before the one-time sharing rule.
async function previouslyInvited(user) {
  return !!user.invitationDay || !!await Invitation.exists({ userId: user._id, status: 'approved' });
}

// Return only this viewer's progress and available tasks.
exports.list = async function list(user) {
  const [tasks, config] = await Promise.all([
    Task.find({ active: true, builtin: { $ne: 'video' }, $or: [{ kind: 'ad' }, { _id: { $nin: user.completedTasks } }] }).lean(),
    social.settings(),
  ]);
  const date = builtin.today();
  const [invited, { socialTasks, ...schedule }] = await Promise.all([
    tasks.some(task => task.builtin === 'invite') && previouslyInvited(user),
    social.socialWallet(user, config),
  ]);
  const visible = tasks.filter(task => (!isVip(user) || task.kind !== 'ad') && (task.builtin !== 'invite' || !invited));
  const wallet = builtin.walletTasks(user, visible);
  const available = wallet.tasks.filter(task => task.kind === 'ad' ||
    task.builtin || social.validLink(task.url));
  return { canPurchase: user.type === 'registered', products: social.catalogue(config, user), vipStartedAt: isVip(user) ? user.vipStartedAt ?? null : null,
    vipUntil: isVip(user) ? user.vipUntil : null,
    purchaseCount: user.purchaseIds?.length || 0, userId: user.id, coins: user.coins, price, freeEpisodes: maxFreeEpisodes, ads,
    episodeAds: daily.usage(user, 'episode', date), pendingRewards: user.pendingRewards, feedbackCoins: feedbackReward(user), checkin: wallet.checkin, tasks: [...socialTasks, ...available], ...schedule,
    unlocks: user.unlocks, watched: user.adReceipts.map(receipt => receipt.episodeId) };
};

// Accept a reported link launch or share without collecting proof.
exports.submit = async function submit(user, { taskId, queue }) {
  if (queue) return social.completeLink(user, taskId, queue);
  const task = await Task.findOne({ _id: taskId, active: true, kind: 'manual' }).lean();
  const unavailable = new ApiError('Task unavailable.', 409);
  if (!task) throw unavailable;
  if (task.builtin === 'invite' && await previouslyInvited(user)) throw unavailable;
  const [offer] = builtin.walletTasks(user, [task]).tasks;
  if (!['share', 'invite'].includes(task.builtin) && !social.validLink(offer.url)) throw unavailable;
  if (!(await completeTask(user._id, task)).modifiedCount) throw unavailable;
  return { coins: task.coins };
};

// Apply a task once even if a callback or launch is retried.
async function completeTask(userId, task) {
  const taskId = task._id;
  return User.updateOne({ _id: userId, deletionPending: { $ne: true }, completedTasks: { $ne: taskId } },
    { $addToSet: { completedTasks: taskId }, $push: { pendingRewards: pendingReward(task) } });
}

// Accept only signed provider completions, never a mobile completion flag.
exports.rewardAd = async function rewardAd({ userId, kind, id, transaction }) {
  const user = await User.findOne({ _id: userId, deletionPending: { $ne: true } });
  if (!user) return;
  if (kind === 'checkin') {
    if (id !== builtin.today()) return;
    return daily.record(user, kind, transaction, id);
  }
  if (kind === 'task') {
    const task = await Task.findOne({ _id: id, active: true, kind: 'ad', builtin: { $ne: 'video' } });
    if (task) return daily.record(user, kind, transaction, builtin.today(), task);
    return;
  }
  if (kind !== 'episode' || await checkEpisode(user, id)) return;
  const viewer = await daily.record(user, kind, transaction, builtin.today(), id) || await User.findById(userId);
  if (viewer?.adReceipts.filter(receipt => String(receipt.episodeId) === id).length >= ads) {
    await User.updateOne({ _id: userId, deletionPending: { $ne: true } }, { $addToSet: { unlocks: id } });
  }
};

exports.collect = require('./rewardCollection.service').collect;
exports.saveQueue = social.saveQueue;
exports.removeLink = social.removeLink;
exports.savePrices = social.savePrices;

// Return the editable catalogue to super admins.
exports.dashboard = async function dashboard(_admin, { q } = {}) {
  const [tasks, settings] = await Promise.all([Task.find({ ...adminSearch(Task, q), builtin: { $ne: 'video' } }).sort({ _id: 1 }), social.dashboard(q)]);
  for (const task of tasks) if (task.kind === 'ad') task.coins = Math.min(task.coins, require('../config/rewards').bonusMax);
  return { tasks, ...settings };
};

// Publish a new offer to viewers.
exports.create = async function create(admin, body) {
  if (body.kind === 'manual' && !social.validLink(body.url)) throw new ApiError('Enter a non-TikTok HTTPS link.', 400);
  if (body.kind === 'ad' && body.coins > require('../config/rewards').bonusMax) throw new ApiError('Ad rewards allow up to 7 coins.', 400);
  return Task.create(body);
};

// Adjust future payouts or pause an offer.
exports.edit = async function edit(admin, body, params) {
  if (Object.keys(body).some(key => key !== 'coins') && await Task.exists({ _id: params.id, builtin: { $exists: true } })) {
    throw new ApiError('Only the coin amount can change for this reward.', 400, 'FIXED_REWARD');
  }
  if (body.coins > require('../config/rewards').bonusMax && await Task.exists({ _id: params.id, kind: 'ad' })) {
    throw new ApiError('Ad rewards allow up to 7 coins.', 400);
  }
  const task = await Task.findByIdAndUpdate(params.id, { $set: body }, { new: true, runValidators: true });
  if (!task) throw new ApiError('Task unavailable.', 404);
  return task;
};
