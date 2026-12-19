const DailyStats = require('../models/DailyStats');
const Episode = require('../models/Episode');
const ViewEvent = require('../models/ViewEvent');

const dayMilliseconds = 86400000;

// Normalize report boundaries to midnight UTC.
function utcDay(date) {
  return new Date(Math.floor(date.getTime() / dayMilliseconds) * dayMilliseconds);
}

// Initialize counters without retaining any account identifiers.
function emptyCounts() {
  return { starts: 0, views: 0, viewers: 0, watchSeconds: 0, completions: 0 };
}

// Locate one scope's counters for this day.
function counters(group, scopeId) {
  const key = String(scopeId);
  if (!group.has(key)) group.set(key, { ...emptyCounts(), scopeId });
  return group.get(key);
}

// Count each qualified viewer once per scope using the current viewer's set.
function countEvent(row, event, visited) {
  row.starts++;
  if (event.qualifiedAt || event.replay) row.watchSeconds += event.activeSeconds;
  if (!event.qualifiedAt) return;
  row.views++;
  if (event.completedAt) row.completions++;
  if (!visited.has(row)) row.viewers++;
  visited.add(row);
}

// Move a viewer to VIP at most once, even if the pass starts halfway through a day.
function countMembership(drama, event, membership) {
  drama.vipViewers ??= 0;
  drama.unknownViewers ??= 0;
  if (!event.qualifiedAt) return;
  const previous = membership.get(drama);
  if (previous === 'vip') return;
  if (event.vipAtStart) {
    if (previous === 'unknown') drama.unknownViewers--;
    drama.vipViewers++;
    membership.set(drama, 'vip');
  } else if (event.vipAtStart == null && event.viewerType !== 'guest' && !previous) {
    drama.unknownViewers++;
    membership.set(drama, 'unknown');
  }
}

// Rebuild one UTC day, streaming sessions in viewer and playback order.
async function calculateDay(day, now, excludeSeeds = false) {
  const site = emptyCounts();
  const dramas = new Map();
  const episodes = new Map();
  const categories = new Map();
  const numbers = new Map();
  const end = new Date(day.getTime() + dayMilliseconds);
  const filter = { startedAt: { $gte: day, $lt: end } };
  if (excludeSeeds) filter.$nor = [{ synthetic: true, playbackId: /^seedViews:/ }];
  let includesSeeds = false;
  const ids = await ViewEvent.distinct('episodeId', filter);
  for (const episode of await Episode.find({ _id: { $in: ids } }, 'episodeNumber').lean()) {
    numbers.set(String(episode._id), episode.episodeNumber);
  }
  const events = ViewEvent.find(filter).sort({ viewerKey: 1, startedAt: 1, _id: 1 })
    .allowDiskUse(true).lean().cursor();
  const visited = new Set();
  const progress = new Map();
  const membership = new Map();
  let viewer;
  for await (const event of events) {
    if (event.synthetic && event.playbackId.startsWith('seedViews:')) includesSeeds = true;
    if (viewer !== event.viewerKey) {
      viewer = event.viewerKey;
      visited.clear();
      progress.clear();
      membership.clear();
    }
    const drama = counters(dramas, event.dramaId);
    const episode = counters(episodes, event.episodeId);
    episode.dramaId = event.dramaId;
    episode.reached ??= 0;
    countMembership(drama, event, membership);
    // Older events may contain multiple qualified starts for one viewer on the same day.
    if (event.qualifiedAt && visited.has(episode)) {
      event.qualifiedAt = null;
      event.replay = true;
    }
    countEvent(site, event, visited);
    countEvent(drama, event, visited);
    countEvent(episode, event, visited);
    for (const categoryId of new Set(event.categoryIds.map(String))) {
      countEvent(counters(categories, categoryId), event, visited);
    }

    // Advance only through consecutive qualified episodes starting at one.
    const number = numbers.get(String(event.episodeId));
    if (event.qualifiedAt && number === (progress.get(drama) || 0) + 1) {
      episode.reached++;
      progress.set(drama, number);
    }
  }
  const snapshot = {
    day, ...site,
    dramas: [...dramas.values()],
    episodes: [...episodes.values()],
    categories: [...categories.values()],
    refreshedAt: now,
    finalizedAt: now - end >= dayMilliseconds ? now : null,
  };
  if (includesSeeds) snapshot.withoutSeedViews = await calculateDay(day, now, true);
  return snapshot;
}

// Atomically publish the report and any real-only totals needed by seed cleanup.
async function rebuildDay(day, now) {
  const snapshot = await calculateDay(day, now);
  await DailyStats.replaceOne({ day }, snapshot, { upsert: true });
}

// Catch up missing days while all raw sessions for those days still exist.
async function refreshDailyStats(now = new Date()) {
  const today = utcDay(now);
  const oldest = new Date(today.getTime() - 29 * dayMilliseconds);
  const finalized = await DailyStats.distinct('day', { day: { $gte: oldest }, finalizedAt: { $ne: null } });
  const complete = new Set(finalized.map(Number));
  for (let time = today.getTime(); time >= oldest.getTime(); time -= dayMilliseconds) {
    if (!complete.has(time)) await rebuildDay(new Date(time), now);
  }
}

const pending = new Map();

// Rebuild provisional snapshots only when new playback data has arrived.
async function refreshDay(day) {
  const previous = await DailyStats.findOne({ day }, 'refreshedAt').lean();
  if (previous?.refreshedAt && !await ViewEvent.exists({
    startedAt: { $gte: day, $lt: new Date(day.getTime() + dayMilliseconds) },
    $or: [{ startedAt: { $gte: previous.refreshedAt } }, { lastReceivedAt: { $gte: previous.refreshedAt } }],
  })) return;
  await rebuildDay(day, new Date());
}

// Share one refresh across simultaneous dashboard and series queries.
async function refreshOpenDays(from, to) {
  const today = utcDay(new Date()).getTime();
  for (const time of [today, today - dayMilliseconds]) {
    if (time < from || time >= to) continue;
    if (!pending.has(time)) {
      pending.set(time, refreshDay(new Date(time)).finally(() => pending.delete(time)));
    }
    await pending.get(time);
  }
}

module.exports = { refreshOpenDays, refreshDailyStats, rebuildDay, utcDay, dayMilliseconds };
