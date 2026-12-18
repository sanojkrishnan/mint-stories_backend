const { createHmac, randomUUID } = require('node:crypto');
const { environment } = require('../config/env');
const { ApiError } = require('../middleware/errorHandler');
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
async function startPlayback(episode, user, previousId) {
  if (previousId) {
    const event = await findPlayback(user, previousId);
    if (!event.episodeId.equals(episode._id)) {
      throw new ApiError('Episode mismatch.', 400, 'INVALID_PLAYBACK');
    }
    return previousId;
  }
  if (!(episode.durationSeconds > 0)) return undefined;
  const drama = await Drama.findOne({ _id: episode.dramaId, status: 'published' });
  if (!drama) return undefined;
  const startedAt = new Date();
  const event = await ViewEvent.create({
    playbackId: randomUUID(),
    episodeId: episode._id,
    dramaId: drama._id,
    categoryIds: drama.categoryIds,
    viewerKey: viewerKey(user, startedAt),
    viewerType: user.type,
    durationSeconds: episode.durationSeconds,
    startedAt,
    expiresAt: new Date(startedAt.getTime() + 30 * dayMilliseconds),
  });
  return event.playbackId;
}

// Apply cumulative samples atomically without regressing totals on retries.
async function recordView(user, { playbackId, activeSeconds, uniqueSeconds, ranges }) {
  const event = await findPlayback(user, playbackId);
  const now = new Date();
  if (uniqueSeconds > event.durationSeconds || activeSeconds > (now - event.startedAt) / 1000) {
    throw new ApiError('Impossible playback duration.', 400, 'INVALID_DURATION');
  }
  const updates = { activeSeconds, uniqueSeconds, lastReceivedAt: now };
  if (activeSeconds >= Math.min(10, event.durationSeconds * 0.8)) {
    updates.qualifiedAt = { $ifNull: ['$qualifiedAt', now] };
    if (uniqueSeconds >= event.durationSeconds * 0.9) {
      updates.completedAt = { $ifNull: ['$completedAt', now] };
    }
  }
  const updated = await ViewEvent.findOneAndUpdate({
    _id: event._id,
    activeSeconds: { $lt: activeSeconds },
    uniqueSeconds: { $lte: uniqueSeconds },
    $expr: { $lte: [{ $subtract: [uniqueSeconds, '$uniqueSeconds'] },
      { $add: [{ $subtract: [activeSeconds, '$activeSeconds'] }, 0.000001] }] },
  }, [{ $set: updates }], { returnDocument: 'after', updatePipeline: true });
  const accepted = updated || await ViewEvent.findById(event._id);
  if (accepted.completedAt || (updated && await resumedCompletion(user, updated, ranges))) {
    await User.updateOne({ _id: user._id, completedEpisodes: { $ne: event.episodeId } },
      { $addToSet: { completedEpisodes: event.episodeId } });
  }
  return {
    activeSeconds: accepted.activeSeconds,
    uniqueSeconds: accepted.uniqueSeconds,
    qualified: Boolean(accepted.qualifiedAt),
    completed: Boolean(accepted.completedAt),
  };
}

module.exports = { startPlayback, recordView };
