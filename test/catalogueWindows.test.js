const assert = require('node:assert/strict');
const { test } = require('node:test');
const request = require('supertest');
const app = require('../src/app');
const Drama = require('../src/models/Drama');
const Episode = require('../src/models/Episode');
const releases = require('../src/services/release.service');
const { releaseFilter, initializeReleaseDates } = require('../src/services/catalogueWindows.service');
const { createCatalogueService } = require('../src/services/catalogue.service');
const { createFakeCatalogueModels } = require('../test-support/fakeCatalogueModels');
require('../test-support/analyticsDatabase').useAnalyticsDatabase();

// Follow a January release through the February month-end boundary.
test('Featured lasts seven days then New lasts one UTC calendar month', async () => {
  const series = await Drama.create({ title: 'Winter', status: 'published', publishedAt: new Date('2026-01-24T12:00Z') });
  // Query the same windows used by Home and subsequent pages.
  async function visible(section, instant) {
    return Boolean(await Drama.exists({ _id: series.id, ...releaseFilter(section, new Date(instant)) }));
  }
  assert.equal(await visible('featured', '2026-01-31T11:59:59.999Z'), true);
  assert.equal(await visible('featured', '2026-01-31T12:00Z'), false);
  assert.equal(await visible('new', '2026-01-31T12:00Z'), true);
  assert.equal(await visible('new', '2026-02-28T11:59:59.999Z'), true);
  assert.equal(await visible('new', '2026-02-28T12:00Z'), false);
});

// Check pagination, sorting, backfill and the first playable episode event.
test('older series return to the front only on new release', async () => {
  const day = 86400000;
  const now = Date.now();
  const items = await Drama.create([3, 1, 11, 9, 60].map(age => ({
    title: 'Show ' + age, status: 'published', publishedAt: new Date(now - age * day),
  })));
  const series = items[4];
  await Drama.updateOne({ _id: series.id }, { $unset: { latestReleaseAt: 1 } });
  await initializeReleaseDates();
  assert.equal((await Drama.findById(series.id)).latestReleaseAt.getTime(), now - 60 * day);
  const client = request(app);
  const home = (await client.get('/api/v1/home?limit=1').expect(200)).body.data;
  assert.equal(home.banners[0].title, 'Show 1');
  assert.equal(home.newReleases[0].title, 'Show 9');
  for (const [section, title] of [['featured', 'Show 3'], ['new', 'Show 11']]) {
    const page = await client.get('/api/v1/dramas').query({ section, page: 2, limit: 1 }).expect(200);
    assert.equal(page.body.data.items[0].title, title);
    assert.equal(page.body.data.total, 2);
  }
  const episode = await Episode.create({ dramaId: series.id, episodeNumber: 1, status: 'ready', hlsPath: 'master.m3u8' });
  await releases.publish(episode, true);
  const first = await Drama.findById(series.id);
  await releases.publish(episode, true);
  assert.deepEqual((await Drama.findById(series.id)).latestReleaseAt, first.latestReleaseAt);
  assert.equal((await client.get('/api/v1/home').expect(200)).body.data.banners[0]._id, series.id);
  assert.equal((await client.get('/api/v1/dramas').expect(200)).body.data.items[0]._id, series.id);
});

// Verify the global cap even when the requested page crosses rank fifty.
test('Trending ends at rank 50 for every page size', async () => {
  const trending = Array.from({ length: 70 }, (_, index) => ({ _id: String(index + 1) }));
  const catalogue = createCatalogueService(createFakeCatalogueModels({ trending }));
  for (const limit of [1, 17, 20, 50]) {
    const page = Math.ceil(50 / limit);
    const last = await catalogue.getTrendingPage({ page, limit });
    assert.equal(last.items.at(-1)._id, '50');
    assert.equal(last.hasMore, false);
    assert.deepEqual(await catalogue.getTrendingPage({ page: page + 1, limit }), { items: [], hasMore: false });
  }
});
