const EpisodeProgress = require('../models/EpisodeProgress');

// Measure the union of playback intervals without counting rewatches twice.
function coveredSeconds(ranges) {
  let end = 0;
  let total = 0;
  for (const [start, stop] of ranges.sort((left, right) => left[0] - right[0])) {
    total += Math.max(0, stop - Math.max(start, end));
    end = Math.max(end, stop);
  }
  return total;
}

// Save only measured coverage from a newly accepted cumulative report.
async function resumedCompletion(user, event, ranges) {
  if (!ranges?.length || user.completedEpisodes.includes(event.episodeId)) return false;
  if (ranges.some(([start, end]) => end <= start || end > event.durationSeconds + 0.1) ||
      Math.abs(coveredSeconds(ranges) - event.uniqueSeconds) > 0.00001) return false;
  const scope = { userId: user._id, episodeId: event.episodeId };
  const key = { playbackId: event.playbackId };
  const fields = { ...scope, expiresAt: event.expiresAt, ranges, seconds: event.uniqueSeconds };
  try {
    await EpisodeProgress.updateOne({ ...key, seconds: { $lt: event.uniqueSeconds } },
      { $set: fields }, { upsert: true });
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
  const previous = await EpisodeProgress.find(scope).select('ranges').sort({ _id: -1 }).limit(100).lean();
  return coveredSeconds(previous.flatMap(session => session.ranges)) >= event.durationSeconds * 0.9;
}

module.exports = { resumedCompletion };
