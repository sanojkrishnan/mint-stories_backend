const assert = require('node:assert/strict');
const { test } = require('node:test');
const { useAnalyticsDatabase } = require('../test-support/analyticsDatabase');
const { seedDatabase } = require('../scripts/seed');
const { seedViews } = require('../scripts/seedViews');
const ViewEvent = require('../src/models/ViewEvent');
const DailyStats = require('../src/models/DailyStats');
const Episode = require('../src/models/Episode');
const { utcDay, dayMilliseconds } = require('../src/services/dailyStats.service');

useAnalyticsDatabase();

// Reuse the temporary database opened by the test suite.
async function keepConnection() {}

// Check the production safeguard for both modes.
test('production blocks view insertion and cleanup', async () => {
  const previous = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    await assert.rejects(seedViews(), /production/);
    await assert.rejects(seedViews(true), /production/);
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
});

// Exercise the actual daily rollup, including replacement of finalized reports.
test('synthetic views form declining funnels and clear without losing real traffic', async () => {
  await assert.rejects(seedViews(), /catalogue incomplete/);
  await seedDatabase({ connect: keepConnection, disconnect: keepConnection });
  const episode = await Episode.findOne({ episodeNumber: 1 });
  const day = new Date(utcDay(new Date()) - 5 * dayMilliseconds);
  await ViewEvent.create({
    playbackId: 'real', viewerKey: 'real', viewerType: 'guest',
    startedAt: day, qualifiedAt: new Date(day.getTime() + 10000),
    durationSeconds: 90, activeSeconds: 12, uniqueSeconds: 12,
    dramaId: episode.dramaId, episodeId: episode._id,
    expiresAt: new Date(day.getTime() + 30 * dayMilliseconds),
  });
  await seedViews();
  const totals = new Map();
  const reports = await DailyStats.find();
  assert.equal(reports.length, 29);
  let incomplete = 0;
  for (const report of reports) {
    assert.ok(report.viewers > 0);
    incomplete += report.views - report.completions;
    for (const row of report.episodes) {
      const id = String(row.scopeId);
      totals.set(id, (totals.get(id) || 0) + row.reached);
    }
  }
  assert.ok(incomplete > 1);
  assert.equal(totals.size, 50);
  let previous = Infinity;
  for (const item of await Episode.find().sort({ dramaId: 1, episodeNumber: 1 })) {
    const reached = totals.get(item.id);
    assert.ok(reached > 0);
    if (item.episodeNumber > 1) assert.ok(reached < previous);
    previous = reached;
  }
  const oldDay = new Date(day - 40 * dayMilliseconds);
  const saved = await DailyStats.findOne({ day }).select('+withoutSeedViews').lean();
  assert.equal(saved.withoutSeedViews.views, 1);
  saved.withoutSeedViews.day = oldDay;
  await DailyStats.create({ ...saved, _id: undefined, day: oldDay });
  await seedViews(true);
  assert.equal(await ViewEvent.countDocuments(), 1);
  assert.equal((await DailyStats.findOne({ day })).views, 1);
  assert.equal((await DailyStats.findOne({ day: oldDay })).views, 1);
  assert.equal(await DailyStats.countDocuments({ withoutSeedViews: { $exists: true } }), 0);
  assert.equal(await DailyStats.countDocuments({ views: { $gt: 0 } }), 2);
});
