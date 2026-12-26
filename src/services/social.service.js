const { seriesEngagement } = require('./seriesEngagement.service');
const { createUserService } = require('./user.service');
const { addFavorite } = createUserService();
const Episode = require('../models/Episode');
const Drama = require('../models/Drama');
const Favorite = require('../models/Favorite');
const { EpisodeLike, EpisodeComment, EpisodeShare } = require('../models/EpisodeSocial');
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
  if (started) await addFavorite(user._id, drama._id, true);
  const [counts, liked, likeCount, commentCount, favorite] = await Promise.all([
    seriesEngagement(drama._id),
    EpisodeLike.exists({ episodeId, userId: user._id }),
    EpisodeLike.countDocuments({ episodeId }),
    EpisodeComment.countDocuments({ episodeId }),
    Favorite.exists({ userId: user._id, dramaId: drama._id, removedAt: null }),
  ]);
  return { ...counts, title: drama.title, liked: !!liked, likeCount, commentCount,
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

// Keep user identifiers and contact information private.
function publicComment({ _id, text, createdAt, userId }) {
  return { _id, text, createdAt, author: userId?.displayName?.trim() || 'Viewer' };
}

// Read an extra row to detect older comments.
async function listComments(episodeId, before) {
  await getPublishedDrama(episodeId);
  const filter = { episodeId };
  if (before) filter._id = { $lt: before };
  const comments = await EpisodeComment.find(filter).sort({ _id: -1 }).limit(21)
    .populate('userId', 'displayName');
  const items = comments.slice(0, 20).map(publicComment);
  return { items, next: comments.length > 20 ? items.at(-1)._id : null };
}

// Derive authorship from the current session.
async function addComment(episodeId, user, text) {
  await getPublishedDrama(episodeId);
  const comment = await EpisodeComment.create({ episodeId, userId: user._id, text });
  return publicComment({ ...comment.toObject(), userId: user });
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

module.exports = { getSocialState, setLike, listComments, addComment, recordShare };
