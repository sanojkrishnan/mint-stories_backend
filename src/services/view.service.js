const { createHmac, randomUUID } = require('node:crypto');
const { environment } = require('../config/env');
const { ApiError } = require('../middleware/errorHandler');
const { isVip } = require('./purchase.service');
const EpisodeView = require('../models/EpisodeView');
const ViewEvent = require('../models/ViewEvent');
const { resumedCompletion } = require('./coverage.service');
const User = require('../models/User');
const Drama = require('../models/Drama');

const dayMilliseconds = 86400000;

// Limit viewer correlation to a single UTC day.
function viewerKey(user, startedAt) {
  return createHmac('sha256', environment.playbackSigningSecret)
    .update('viewer/' + startedAt.toISOString().slice(0, 10) + '/' + user._id)
    .digest('hex');
}

// Check ownership and age before accepting samples or refreshing playback.
async function findPlayback(user, playbackId) {
  const event = await ViewEvent.findOne({ playbackId });
  if (!event || Date.now() - event.startedAt.getTime() >= dayMilliseconds ||
      event.viewerKey !== viewerKey(user, event.startedAt)) {
    throw new ApiError('Playback unavailable.', 404, 'UNKNOWN_PLAYBACK');
  }
  return event;
}

// Snapshot the catalogue once and keep the same session on signed URL renewal.
async function startPlayback(episode, user, previousId, authorizedDrama) {
  if (previousId) {
    const event = await findPlayback(user, previousId);
    if (!event.episodeId.equals(episode._id)) {
      throw new ApiError('Episode mismatch.', 400, 'INVALID_PLAYBACK');
    }
    return previousId;
  }
  if (!(episode.durationSeconds > 0)) return undefined;
  const drama = authorizedDrama ?? await Drama.findOne({ _id: episode.dramaId, status: 'published' });
  if (!drama) return undefined;
  const startedAt = new Date();
  const event = await ViewEvent.create({
    playbackId: randomUUID(),
    episodeId: episode._id,
    dramaId: drama._id,
    categoryIds: drama.categoryIds,
    viewerKey: viewerKey(user, startedAt),
    viewerType: user.type,
    vipAtStart: Boolean(isVip(user)),
    durationSeconds: episode.durationSeconds,
    startedAt,
    expiresAt: new Date(startedAt.getTime() + 30 * dayMilliseconds),
  });
  return event.playbackId;
}

// Elect a single playback even when two devices cross the threshold together.
async function qualify(user, event) {
  if (!event.measuredAt || event.qualifiedAt || event.replay) return event;
  const _id = user._id + '/' + event.episodeId;
  const first = await EpisodeView.findOneAndUpdate({ _id },
    { $setOnInsert: { userId: user._id, playbackId: event.playbackId } },
    { upsert: true, returnDocument: 'after' });
  const fields = first.playbackId === event.playbackId ? { qualifiedAt: event.measuredAt } : { replay: true };
  return ViewEvent.findByIdAndUpdate(event._id, { $set: { ...fields, lastReceivedAt: new Date() } }, { returnDocument: 'after' });
}

// Apply cumulative samples atomically without regressing totals on retries.
async function recordView(user, { playbackId, activeSeconds, mediaSeconds = activeSeconds, uniqueSeconds, ranges }) {
  const event = await findPlayback(user, playbackId);
  const now = new Date();
  if (uniqueSeconds > mediaSeconds || mediaSeconds > 2 * activeSeconds + 0.000001 ||
      mediaSeconds < 0.5 * activeSeconds - 0.000001 ||
      uniqueSeconds > event.durationSeconds || activeSeconds > (now - event.startedAt) / 1000) {
    throw new ApiError('Impossible playback duration.', 400, 'INVALID_DURATION');
  }
  const updates = { activeSeconds, mediaSeconds, uniqueSeconds, lastReceivedAt: now };
  if (activeSeconds >= 10 || mediaSeconds >= event.durationSeconds * 0.8) {
    updates.measuredAt = { $ifNull: ['$measuredAt', now] };
    if (uniqueSeconds >= event.durationSeconds * 0.9) {
      updates.completedAt = { $ifNull: ['$completedAt', now] };
    }
  }
  // Check each newly reported interval as well as the cumulative speed range.
  const mediaDelta = { $subtract: [mediaSeconds, { $ifNull: ['$mediaSeconds', '$activeSeconds'] }] };
  const activeDelta = { $subtract: [activeSeconds, '$activeSeconds'] };
  const updated = await ViewEvent.findOneAndUpdate({
    _id: event._id,
    activeSeconds: { $lt: activeSeconds },
    uniqueSeconds: { $lte: uniqueSeconds },
    $expr: { $and: [
      { $lte: [{ $subtract: [uniqueSeconds, '$uniqueSeconds'] }, { $add: [mediaDelta, 0.000001] }] },
      { $lte: [mediaDelta, { $add: [{ $multiply: [activeDelta, 2] }, 0.000001] }] },
      { $gte: [mediaDelta, { $subtract: [{ $multiply: [activeDelta, 0.5] }, 0.000001] }] },
    ] },
  }, [{ $set: updates }], { returnDocument: 'after', updatePipeline: true });
  const accepted = await qualify(user, updated || await ViewEvent.findById(event._id));
  const completed = Boolean(accepted.completedAt || (updated && await resumedCompletion(user, updated, ranges)));
  if (completed) {
    await User.updateOne({ _id: user._id, completedEpisodes: { $ne: event.episodeId } },
      { $addToSet: { completedEpisodes: event.episodeId } });
  }
  return {
    activeSeconds: accepted.activeSeconds,
    uniqueSeconds: accepted.uniqueSeconds,
    qualified: Boolean(accepted.qualifiedAt),
    completed,
  };
}

module.exports = { startPlayback, recordView };
