const Drama = require('../models/Drama');
const Episode = require('../models/Episode');
const WatchHistory = require('../models/WatchHistory');

// Choose a new series without starting playback or spending a preview.
module.exports = async function getNextDrama(dramaId, userId) {
  const current = await Drama.findOne({ _id: dramaId, status: 'published' }).select('categoryIds');
  if (!current?.categoryIds.length) return null;
  const seen = await WatchHistory.distinct('dramaId', { userId });
  const [next] = await Drama.aggregate([
    { $match: { _id: { $nin: [current._id, ...seen] }, status: 'published',
      categoryIds: { $in: current.categoryIds } } },
    { $sort: { latestReleaseAt: -1, _id: -1 } },
    { $lookup: {
      from: Episode.collection.name, localField: '_id', foreignField: 'dramaId', as: 'first',
      pipeline: [
        { $match: { episodeNumber: 1, status: 'ready', hlsPath: { $type: 'string', $ne: '' } } },
        { $project: { _id: 1 } },
      ],
    } },
    { $match: { 'first.0': { $exists: true } } },
    { $limit: 1 },
    { $project: { title: 1, coverUrl: 1, synopsis: 1, totalEpisodes: 1 } },
  ]);
  return next || null;
};
