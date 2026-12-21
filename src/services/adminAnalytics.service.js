const { getSeriesRevenue } = require('./seriesRevenue.service');
const { seriesEngagement } = require('./seriesEngagement.service');
const { EpisodeLike, EpisodeComment } = require('../models/EpisodeSocial');
const Category = require('../models/Category');
const Drama = require('../models/Drama');
const Episode = require('../models/Episode');
const DailyStats = require('../models/DailyStats');
const { ApiError } = require('../middleware/errorHandler');
const { utcDay, dayMilliseconds, refreshOpenDays } = require('./dailyStats.service');

// Reject impossible dates and bound the amount of daily data read per request.
function dateRange(query) {
  const to = query.to ? new Date(query.to) : new Date(utcDay(new Date()).getTime() + dayMilliseconds);
  const from = query.from ? new Date(query.from) : new Date(to - 7 * dayMilliseconds);
  if (!(from < to) || to - from > 366 * dayMilliseconds ||
      (query.from && (from.toISOString().slice(0, 10) !== query.from ||
        to.toISOString().slice(0, 10) !== query.to))) {
    throw new ApiError('Choose a valid range of up to 366 days.', 400, 'INVALID_RANGE');
  }
  return { from, to };
}

// Sum independently deduplicated daily counters without linking users across dates.
function summarize(rows) {
  const totals = { views: 0, starts: 0, viewerDays: 0, watchSeconds: 0, completions: 0, reached: 0 };
  for (const row of rows) {
    totals.views += row.views;
    totals.starts += row.starts;
    totals.viewerDays += row.viewers;
    totals.watchSeconds += row.watchSeconds;
    totals.completions += row.completions;
    totals.reached += row.reached || 0;
  }
  totals.completionRate = totals.views ? totals.completions / totals.views : null;
  return totals;
}

// Group snapshots by stable catalogue ID, preserving daily unique counts.
function groupRows(days, scope, dramaId) {
  const groups = new Map();
  for (const day of days) {
    for (const row of day[scope]) {
      if (dramaId && String(row.dramaId) !== dramaId) continue;
      const id = String(row.scopeId);
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push({ ...row, day: day.day });
    }
  }
  return groups;
}

// Include daily unique viewers alongside the range totals for each item.
function describeItem(id, name, rows = []) {
  const daily = [];
  for (const row of rows) daily.push({ day: row.day, uniqueViewers: row.viewers, views: row.views });
  return { id, name: name || id, ...summarize(rows), daily };
}

// Rank series or categories by qualified play count.
async function rankings(days, scope) {
  const groups = groupRows(days, scope);
  const model = scope === 'dramas' ? Drama : Category;
  const labels = new Map();
  for (const item of await model.find({ _id: { $in: [...groups.keys()] } }, 'name title').lean()) {
    labels.set(String(item._id), item.title || item.name);
  }
  const items = [];
  for (const [id, rows] of groups) items.push(describeItem(id, labels.get(id), rows));

  // Resolve equal counts consistently across pages.
  return items.sort((left, right) => right.views - left.views || left.id.localeCompare(right.id));
}

// Include ready episodes with zero traffic and compute losses before pagination.
async function episodeReport(days, dramaId, funnel) {
  if (!await Drama.exists({ _id: dramaId })) {
    throw new ApiError('Drama not found.', 404, 'DRAMA_NOT_FOUND');
  }
  const groups = groupRows(days, 'episodes', dramaId);
  const episodes = await Episode.find({
    dramaId, $or: [{ status: 'ready' }, { _id: { $in: [...groups.keys()] } }],
  }, 'title episodeNumber').sort({ episodeNumber: 1 }).lean();
  let previous = null;
  const items = [];
  for (const episode of episodes) {
    const id = String(episode._id);
    const item = describeItem(id, episode.title || 'Episode ' + episode.episodeNumber, groups.get(id));
    item.episodeNumber = episode.episodeNumber;
    if (funnel) {
      item.dropped = previous === null ? null : previous - item.reached;
      item.dropOffRate = previous ? item.dropped / previous : null;
      previous = item.reached;
    }
    items.push(item);
  }
  return items;
}

// Count current interactions separately from period-specific audience data.
async function seriesSummary(dramaId, days, coverage, role) {
  const drama = await Drama.findById(dramaId, 'title').lean();
  if (!drama) throw new ApiError('Drama not found.', 404, 'DRAMA_NOT_FOUND');
  const episodeIds = await Episode.distinct('_id', { dramaId });
  const filter = { episodeId: { $in: episodeIds } };
  const [{ saveCount: favorites, shareCount: shares }, likes, comments] = await Promise.all([
    seriesEngagement(dramaId, episodeIds),
    EpisodeLike.countDocuments(filter),
    EpisodeComment.countDocuments(filter),
  ]);
  const daily = [];
  const rows = [];
  for (const day of days) {
    // Each snapshot contains at most one aggregate per drama.
    const row = day.dramas.find(entry => String(entry.scopeId) === dramaId);
    if (row) rows.push(row);
    const totals = summarize(row ? [row] : []);
    daily.push({ ...totals, day: day.day, uniqueViewers: totals.viewerDays,
      refreshedAt: day.refreshedAt, provisional: !day.finalizedAt });
  }
  const totals = summarize(rows);
  // Historical snapshots without membership data cannot establish the viewer split.
  const vip = rows.reduce((sum, row) => sum + (row.vipViewers ?? 0), 0);
  const unknown = rows.reduce((sum, row) => sum + (row.unknownViewers ?? row.viewers), 0);
  return { ...coverage, ...totals, title: drama.title, daily, favorites, shares, likes, comments,
    freeViewerDays: days.length ? totals.viewerDays - vip - unknown : null,
    paidViewerDays: days.length ? vip : null, unknownViewerDays: days.length ? unknown : null,
    revenue: role === 'super_admin' ? await getSeriesRevenue(dramaId, coverage) : null };
}

// Read only the requested breakdown and expose gaps separately from genuine zero days.
async function getAnalytics(report, query, dramaId, role) {
  const { from, to } = dateRange(query);
  await refreshOpenDays(from, to);
  const scope = report === 'summary' ? 'dramas' : dramaId ? 'episodes' : report;
  const projection = 'day starts views viewers watchSeconds completions refreshedAt finalizedAt';
  const days = await DailyStats.find({ day: { $gte: from, $lt: to } }, projection + ' ' + scope)
    .sort({ day: 1 }).lean();
  const daily = [];
  const missingDays = [];
  for (let time = from.getTime(); time < to.getTime(); time += dayMilliseconds) {
    const row = days[daily.length];
    if (row?.day.getTime() !== time) {
      missingDays.push(new Date(time));
      continue;
    }
    daily.push({
      day: row.day, views: row.views, uniqueViewers: row.viewers, starts: row.starts,
      watchSeconds: row.watchSeconds, completions: row.completions,
      refreshedAt: row.refreshedAt, provisional: !row.finalizedAt,
    });
  }
  const coverage = { from, to, missingDays };
  if (report === 'summary') return seriesSummary(dramaId.toLowerCase(), days, coverage, role);
  if (report === 'overview') return { ...coverage, ...summarize(days), daily };
  if (report === 'daily') return { ...coverage, daily };
  const items = dramaId
    ? await episodeReport(days, dramaId.toLowerCase(), report === 'funnel')
    : await rankings(days, scope);
  const start = (query.page - 1) * query.limit;
  return { ...coverage, total: items.length, items: items.slice(start, start + query.limit) };
}

module.exports = { getAnalytics, dateRange };
