const DailyStats = require('../models/DailyStats');
const ViewEvent = require('../models/ViewEvent');
const { utcDay, dayMilliseconds } = require('./dailyStats.service');

// Count the two open UTC days from live sessions and older days from durable reports.
async function getSeriesViews(ids) {
  const cutoff = new Date(utcDay(new Date()).getTime() - dayMilliseconds);
  const [historical, live] = await Promise.all([
    DailyStats.aggregate([
      { $match: { day: { $lt: cutoff }, 'dramas.scopeId': { $in: ids } } },
      { $unwind: '$dramas' },
      { $match: { 'dramas.scopeId': { $in: ids } } },
      { $group: { _id: '$dramas.scopeId', views: { $sum: '$dramas.views' } } },
    ]),
    ViewEvent.aggregate([
      { $match: { dramaId: { $in: ids }, startedAt: { $gte: cutoff }, qualifiedAt: { $ne: null } } },
      { $group: { _id: { drama: '$dramaId', episode: '$episodeId', viewer: '$viewerKey' } } },
      { $group: { _id: '$_id.drama', views: { $sum: 1 } } },
    ]),
  ]);
  const totals = new Map();
  for (const row of [...historical, ...live]) {
    const key = String(row._id);
    totals.set(key, (totals.get(key) ?? 0) + row.views);
  }
  return totals;
}

// Batch repeated cards across all Home sections and leave stored drama documents untouched.
async function addViewCounts(readViews, ...sections) {
  const ids = new Map();
  for (const drama of sections.flat()) ids.set(String(drama._id), drama._id);
  if (!ids.size) return;
  const totals = await readViews([...ids.values()]);
  for (const items of sections) {
    for (const [index, drama] of items.entries()) {
      const viewCount = totals.get(String(drama._id)) ?? 0;
      items[index] = { ...(drama.toObject?.() ?? drama), viewCount };
    }
  }
}

module.exports = { addViewCounts, getSeriesViews };
