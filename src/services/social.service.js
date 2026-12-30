const User = require('../models/User');
﻿const { seriesEngagement } = require('./seriesEngagement.service');
const { createUserService } = require('./user.service');
const { addFavorite } = createUserService();
const Episode = require('../models/Episode');
const Drama = require('../models/Drama');
const Favorite = require('../models/Favorite');
const { EpisodeLike, EpisodeShare } = require('../models/EpisodeSocial');
const { ApiError } = require('../middleware/errorHandler');

// Check availability before reading or writing social data.
async function getPublishedDrama(episodeId) {
  const episode = await Episode.findOne({ _id: episodeId, status: 'ready' });
  const drama = episode && await Drama.findOne({ _id: episode.dramaId, status: 'published' });
  if (!drama) throw new ApiError('Episode unavailable.', 404, 'EPISODE_NOT_READY');
  return drama;
}

// Load public counts and viewer-specific selections.
async function getSocialState(episodeId, user, started = false) {
  const drama = await getPublishedDrama(episodeId);
  if (started) await saveAfterSecondEpisode(user, drama._id, episodeId);
  const [counts, liked, likeCount, favorite] = await Promise.all([
    seriesEngagement(drama._id),
    EpisodeLike.exists({ episodeId, userId: user._id }),
    EpisodeLike.countDocuments({ episodeId }),
    Favorite.exists({ userId: user._id, dramaId: drama._id, removedAt: null }),
  ]);
  return { ...counts, title: drama.title, liked: !!liked, likeCount,
    favorite: !!favorite, guest: user.type === 'guest' };
}

// Apply repeated requests idempotently.
async function setLike(episodeId, userId, liked) {
  await getPublishedDrama(episodeId);
  const filter = { episodeId, userId };
  if (liked) await EpisodeLike.updateOne(filter, { $setOnInsert: filter }, { upsert: true });
  else await EpisodeLike.deleteOne(filter);
  return { liked, likeCount: await EpisodeLike.countDocuments({ episodeId }) };
}

// Keep one share per viewer, episode and UTC day without recording recipients.
async function recordShare(episodeId, userId) {
  const drama = await getPublishedDrama(episodeId);
  const day = new Date();
  day.setUTCHours(0, 0, 0, 0);
  await EpisodeShare.updateOne({ episodeId, userId, day },
    { $setOnInsert: { createdAt: new Date() } }, { upsert: true });
  return seriesEngagement(drama._id);
}

module.exports = { getSocialState, setLike, recordShare };

// Count distinct rendered episodes, excluding playlist requests and retries.
async function saveAfterSecondEpisode(user, dramaId, episodeId) {
  const viewer = user.renderedEpisodes?.includes(episodeId) ? user : await User.findOneAndUpdate(
    { _id: user._id, deletionPending: { $ne: true } },
    { $addToSet: { renderedEpisodes: episodeId } },
    { returnDocument: 'after', projection: { renderedEpisodes: 1 } },
  );
  if (!viewer || viewer.renderedEpisodes.length < 2) return;
  const previous = await Episode.exists({
    dramaId, _id: { $in: viewer.renderedEpisodes, $ne: episodeId },
  });
  if (previous) await addFavorite(user._id, dramaId, true);
}
