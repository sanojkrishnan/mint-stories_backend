const Favorite = require('../models/Favorite');
const WatchHistory = require('../models/WatchHistory');
const SeriesQuality = require('../models/SeriesQuality');
const EpisodeProgress = require('../models/EpisodeProgress');
const EpisodeView = require('../models/EpisodeView');
const { EpisodeLike, EpisodeShare } = require('../models/EpisodeSocial');
const { Claim, Invitation } = require('../models/RewardTask');
const { PushDevice } = require('../models/Release');

// Resolve a collision only after confirming the matching member record exists.
async function reconcile(model, source, memberId, fields) {
  const key = { userId: memberId };
  for (const field of fields) key[field] = source[field];
  const existing = await model.findOne(key).lean();
  if (!existing) throw new Error('Account records changed during transfer.');
  if (model === WatchHistory && source.updatedAt > existing.updatedAt) {
    await model.updateOne({ ...key, updatedAt: { $lt: source.updatedAt } }, {
      $set: { updatedAt: source.updatedAt, lastEpisodeNumber: source.lastEpisodeNumber,
        positionSeconds: source.positionSeconds ?? 0 },
    });
  }
  if (model === Favorite && !source.removedAt && existing.removedAt) {
    await model.updateOne({ ...key, removedAt: existing.removedAt },
      { $unset: { removedAt: 1 }, $max: { createdAt: source.createdAt } });
  }
  if ((model === Claim || model === Invitation) && source.status === 'approved') {
    await model.updateOne({ ...key, status: { $ne: 'approved' } },
      { $set: { status: source.status, proof: source.proof, coins: source.coins } });
  }
  await model.deleteOne({ _id: source._id, userId: source.userId });
}

// Reassign unique records in place, retaining original timestamps and member preferences.
async function transferUnique(model, guestId, memberId, fields) {
  // Collision handling requires the unique index even immediately after startup.
  await model.init();
  for await (const source of model.find({ userId: guestId }).lean().cursor()) {
    try {
      await model.updateOne({ _id: source._id, userId: guestId },
        { $set: { userId: memberId } }, { timestamps: false });
    } catch (error) {
      if (error.code !== 11000) throw error;
      await reconcile(model, source, memberId, fields);
    }
  }
}

// The permanent view key includes the account ID. Re-key it before removing the old entry.
async function transferViews(guestId, memberId) {
  for await (const view of EpisodeView.find({ userId: guestId }).lean().cursor()) {
    const episodeId = view._id.split('/')[1];
    if (!episodeId) throw new Error('Missing episode view identifier.');
    await EpisodeView.updateOne({ _id: memberId + '/' + episodeId },
      { $setOnInsert: { userId: memberId, playbackId: view.playbackId } }, { upsert: true });
    await EpisodeView.deleteOne({ _id: view._id, userId: guestId });
  }
}

// Every step can resume after a partial write on standalone MongoDB.
async function transferGuestRecords(guestId, memberId) {
  for (const model of [PushDevice, EpisodeProgress]) {
    await model.updateMany({ userId: guestId }, { $set: { userId: memberId } }, { timestamps: false });
  }
  for (const [model, ...fields] of [
    [WatchHistory, 'dramaId'], [Favorite, 'dramaId'], [SeriesQuality, 'dramaId'],
    [EpisodeLike, 'episodeId'], [EpisodeShare, 'episodeId', 'day'],
    [Claim, 'taskId'], [Invitation, 'taskId', 'day'],
  ]) await transferUnique(model, guestId, memberId, fields);
  await transferViews(guestId, memberId);
}

module.exports = { transferGuestRecords };
