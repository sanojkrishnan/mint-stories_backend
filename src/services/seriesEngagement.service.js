const Episode = require('../models/Episode');
const Favorite = require('../models/Favorite');
const { EpisodeShare } = require('../models/EpisodeSocial');

// Use the same active saves and seven-day share window for both clients.
async function seriesEngagement(dramaId, episodeIds) {
  const ids = episodeIds ?? await Episode.distinct('_id', { dramaId });
  const since = new Date(Date.now() - 7 * 86400000);
  const [saveCount, shareCount] = await Promise.all([
    Favorite.countDocuments({ dramaId, removedAt: null }),
    EpisodeShare.countDocuments({ episodeId: { $in: ids }, createdAt: { $gte: since } }),
  ]);
  return { saveCount, shareCount };
}

module.exports = { seriesEngagement };
