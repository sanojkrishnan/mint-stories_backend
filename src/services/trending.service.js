const { Types } = require('mongoose');
const Drama = require('../models/Drama');
const Episode = require('../models/Episode');
const { EpisodeLike, EpisodeShare } = require('../models/EpisodeSocial');
const ViewEvent = require('../models/ViewEvent');

// Aggregate by episode before joining so likes, views and shares never multiply each other.
function socialTotals(model, match, metric) {
  return { $unionWith: { coll: model.collection.name, pipeline: [
    { $match: match },
    { $group: { _id: '$episodeId', count: { $sum: 1 } } },
    { $lookup: { from: Episode.collection.name, localField: '_id', foreignField: '_id', as: 'episode' } },
    { $unwind: '$episode' },
    { $match: { 'episode.status': 'ready' } },
    { $group: { _id: '$episode.dramaId', [metric]: { $sum: '$count' } } },
  ] } };
}

// Rank seven days of engagement, keeping exact ties stable across page boundaries.
async function getTrendingDramas(limit, offset = 0) {
  const since = new Date(Date.now() - 7 * 86400000);
  // Existing likes have no timestamp field, but their server-generated IDs record creation time.
  const firstLike = Types.ObjectId.createFromTime(Math.floor(since.getTime() / 1000));
  return ViewEvent.aggregate([
    { $match: { qualifiedAt: { $gte: since }, synthetic: { $ne: true } } },
    { $group: { _id: { drama: '$dramaId', episode: '$episodeId', viewer: '$viewerKey' } } },
    { $group: { _id: '$_id.drama', views: { $sum: 1 } } },
    socialTotals(EpisodeLike, { _id: { $gte: firstLike } }, 'likes'),
    socialTotals(EpisodeShare, { createdAt: { $gte: since } }, 'shares'),
    { $group: { _id: '$_id', likes: { $sum: '$likes' }, views: { $sum: '$views' }, shares: { $sum: '$shares' } } },
    { $lookup: { from: Drama.collection.name, localField: '_id', foreignField: '_id', as: 'drama' } },
    { $unwind: '$drama' },
    { $match: { 'drama.status': 'published' } },
    { $sort: { likes: -1, views: -1, shares: -1, _id: 1 } },
    { $skip: offset },
    { $limit: limit },
    { $replaceRoot: { newRoot: '$drama' } },
  ]).allowDiskUse(true);
}

module.exports = { getTrendingDramas };
