const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Types } = require('mongoose');
const { randomUUID } = require('node:crypto');
const { useAnalyticsDatabase } = require('../test-support/analyticsDatabase');
const DailyStats = require('../src/models/DailyStats');
const ViewEvent = require('../src/models/ViewEvent');
const Episode = require('../src/models/Episode');
const { rebuildDay, utcDay, dayMilliseconds } = require('../src/services/dailyStats.service');

useAnalyticsDatabase();

// Verify independent scopes, ordered progression, late reports and full replacement.
test('daily stats deduplicate viewers and replace prior results including zeros', async () => {
  const day = utcDay(new Date());
  const dramaId = new Types.ObjectId();
  const categoryIds = [new Types.ObjectId(), new Types.ObjectId()];
  const first = await Episode.create({ dramaId, episodeNumber: 1 });
  const second = await Episode.create({ dramaId, episodeNumber: 2 });
  const event = {
    dramaId, categoryIds, viewerType: 'guest', viewerKey: 'a', durationSeconds: 30,
    qualifiedAt: day, activeSeconds: 10, startedAt: day,
    expiresAt: new Date(day.getTime() + 30 * dayMilliseconds),
  };
  for (const episodeId of [first.id, first.id, second.id]) {
    await ViewEvent.create({ ...event, episodeId, playbackId: randomUUID() });
  }
  await ViewEvent.create({ ...event, episodeId: second.id, viewerKey: 'b', playbackId: randomUUID() });
  await ViewEvent.create({ ...event, episodeId: first.id, qualifiedAt: null, playbackId: randomUUID() });
  await rebuildDay(day, day);
  await rebuildDay(day, day);
  const stats = await DailyStats.findOne();
  assert.equal(stats.starts, 5);
  assert.equal(stats.views, 3);
  assert.equal(stats.watchSeconds, 40);
  assert.equal(stats.viewers, 2);
  assert.equal(stats.dramas[0].viewers, 2);
  assert.equal(stats.categories[1].views, 3);
  assert.equal(stats.episodes[1].reached, 1);
  assert.equal(stats.episodes[1].viewers, 2);
  assert.equal(stats.finalizedAt, null);
  // Multiple sessions and a same-day upgrade still count as one VIP viewer.
  for (const vipAtStart of [false, true, true]) {
    await ViewEvent.create({ ...event, viewerType: 'registered', viewerKey: 'member', vipAtStart,
      episodeId: first.id, playbackId: randomUUID() });
  }
  await rebuildDay(day, day);
  const updated = await DailyStats.findOne();
  assert.equal(updated.dramas[0].viewers, 3);
  assert.equal(updated.dramas[0].vipViewers, 1);
  assert.equal(updated.dramas[0].unknownViewers, 0);
  await ViewEvent.deleteMany({});
  await rebuildDay(day, new Date(day.getTime() + 2 * dayMilliseconds));
  assert.equal(await DailyStats.countDocuments(), 1);
  const empty = await DailyStats.findOne();
  assert.ok(empty.finalizedAt);
  assert.equal(empty.views, 0);
  assert.equal(empty.categories.length, 0);
});
