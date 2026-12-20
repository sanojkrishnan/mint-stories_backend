const { Types } = require('mongoose');
const Drama = require('../models/Drama');
const Episode = require('../models/Episode');
const WatchHistory = require('../models/WatchHistory');

// Only expose public episode fields and never issue a playback grant during paging.
const opener = { $lookup: {
  from: Episode.collection.name, localField: '_id', foreignField: 'dramaId', as: 'first',
  pipeline: [
    { $match: { episodeNumber: 1, status: 'ready', hlsPath: { $type: 'string', $ne: '' } } },
    { $project: { episodeNumber: 1, thumbnailUrl: 1, title: 1, isFree: 1 } },
  ],
} };
const playable = { $match: { 'first.0': { $exists: true } } };
const card = { title: 1, coverUrl: 1, synopsis: 1, totalEpisodes: 1 };

// Choose a new series without starting playback or spending a preview.
async function getNextDrama(dramaId, userId, includeEpisode = false) {
  const current = dramaId && await Drama.findOne({ _id: dramaId, status: 'published' }).select('categoryIds');
  if (dramaId && !current?.categoryIds.length) return null;
  const seen = await WatchHistory.distinct('dramaId', { userId });
  const filter = { _id: { $nin: seen }, status: 'published' };
  if (current) {
    seen.push(current._id);
    filter.categoryIds = { $in: current.categoryIds };
  }
  const [next] = await Drama.aggregate([
    { $match: filter },
    ...(current ? [{ $sort: { latestReleaseAt: -1, _id: -1 } }] : []),
    opener, playable,
    current ? { $limit: 1 } : { $sample: { size: 1 } },
    { $project: includeEpisode ? withEpisode : card },
  ]);
  return next || null;
}

const withEpisode = { ...card, firstEpisode: { $arrayElemAt: ['$first', 0] } };

// Keep a stable descending cursor even when watching a page changes watch history.
async function feed(userId, before) {
  const filter = { status: 'published' };
  if (before) filter._id = { $lt: new Types.ObjectId(before) };
  const [items, suggested] = await Promise.all([
    Drama.aggregate([{ $match: filter }, { $sort: { _id: -1 } }, opener, playable,
      { $limit: 21 }, { $project: withEpisode }]),
    before ? null : getNextDrama(null, userId, true),
  ]);
  const nextCursor = items.length > 20 ? String(items[19]._id) : null;
  items.length = Math.min(items.length, 20);
  if (suggested) {
    const index = items.findIndex(item => item._id.equals(suggested._id));
    if (index >= 0) items.splice(index, 1);
    items.unshift(suggested);
  }
  return { items, nextCursor };
}

module.exports = getNextDrama;
module.exports.feed = feed;
