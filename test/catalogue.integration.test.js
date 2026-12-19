const assert = require('node:assert/strict');
const { after, before, beforeEach, test } = require('node:test');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { createApp } = require('../src/app');
const Category = require('../src/models/Category');
const Drama = require('../src/models/Drama');
const Episode = require('../src/models/Episode');
const { EpisodeLike } = require('../src/models/EpisodeSocial');
const { seedDatabase } = require('../scripts/seed');

const app = createApp();
let mongoServer;

/** Starts an isolated temporary MongoDB server for the catalogue integration suite. */
before(async () => {
  mongoServer = await MongoMemoryServer.create({ binary: { version: '7.0.24' } });
  await mongoose.connect(mongoServer.getUri(), { dbName: 'catalogue_integration' });
  await Promise.all([
    Category.syncIndexes(),
    Drama.syncIndexes(),
    Episode.syncIndexes(),
    EpisodeLike.syncIndexes(),
  ]);
});

/** Clears the temporary collections after the integration suite finishes. */
after(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

/** Clears the temporary catalogue before each test. */
beforeEach(async () => {
  await Promise.all([
    Category.deleteMany({}),
    Drama.deleteMany({}),
    Episode.deleteMany({}),
    EpisodeLike.deleteMany({}),
  ]);
});

/** Verifies GET categories returns only active records with stable pagination. */
test('GET /api/v1/categories queries the temporary MongoDB catalogue', async () => {
  await insertCatalogueFixture();
  const response = await request(app).get('/api/v1/categories?page=1&limit=1');

  assert.equal(response.status, 200);
  assert.equal(response.body.data.total, 2);
  assert.equal(response.body.data.items.length, 1);
  assert.equal(response.body.data.items[0].slug, 'romance');
});

/** Verifies GET dramas applies category, tag, publication, and page filters in MongoDB. */
test('GET /api/v1/dramas filters and paginates MongoDB documents', async () => {
  await insertCatalogueFixture();
  const response = await request(app).get('/api/v1/dramas?category=romance&tag=moon&page=1&limit=1');

  assert.equal(response.status, 200);
  assert.equal(response.body.data.total, 1);
  assert.equal(response.body.data.items[0].title, 'Moonlight Promise');
  assert.equal(response.body.data.items[0].status, 'published');
});

/** Verifies GET search matches title/tag records without returning unpublished rows. */
test('GET /api/v1/search searches the temporary MongoDB catalogue', async () => {
  await insertCatalogueFixture();
  const response = await request(app).get('/api/v1/search?q=moon');

  assert.equal(response.status, 200);
  assert.equal(response.body.data.total, 1);
  assert.equal(response.body.data.items[0].title, 'Moonlight Promise');
});

/** Verifies GET drama detail exposes published documents and hides drafts. */
test('GET /api/v1/dramas/:dramaId enforces publication in MongoDB', async () => {
  const fixture = await insertCatalogueFixture();
  const published = await request(app).get(`/api/v1/dramas/${fixture.published._id}`);
  const draft = await request(app).get(`/api/v1/dramas/${fixture.draft._id}`);

  assert.equal(published.status, 200);
  assert.equal(published.body.data.title, 'Moonlight Promise');
  assert.equal(draft.status, 404);
});

/** Verifies GET drama episodes returns ready records in order and hides draft parents. */
test('GET /api/v1/dramas/:dramaId/episodes enforces ready and published states', async () => {
  const fixture = await insertCatalogueFixture();
  const response = await request(app)
    .get(`/api/v1/dramas/${fixture.published._id}/episodes?limit=50`);
  const draftEpisodes = await request(app)
    .get(`/api/v1/dramas/${fixture.draft._id}/episodes`);

  assert.equal(response.status, 200);
  assert.equal(response.body.data.total, 2);
  assert.deepEqual(response.body.data.items.map((episode) => episode.episodeNumber), [1, 2]);
  assert.ok(response.body.data.items.every((episode) => episode.status === 'ready'));
  assert.equal(draftEpisodes.status, 404);
});

/** Verifies GET home composes banner, trending, releases, and category data from MongoDB. */
test('GET /api/v1/home fills all sections from the temporary database', async () => {
  await insertCatalogueFixture();
  const response = await request(app).get('/api/v1/home');

  assert.equal(response.status, 200);
  assert.deepEqual(response.body.data.banners.map((drama) => drama.title), [
    'Moonlight Promise',
  ]);
  assert.deepEqual(response.body.data.trending.map((drama) => drama.title), [
    'Moonlight Promise',
    'The Hidden Key',
  ]);
  assert.deepEqual(response.body.data.newReleases.map(item => item.title), ['The Hidden Key']);
  assert.equal(response.body.data.byCategory.length, 2);
  assert.ok(response.body.data.byCategory.every((section) => section.dramas.every(
    (drama) => drama.status === 'published',
  )));
});

// Combine archived and live views without counting current snapshots or unqualified starts.
test('series cards share qualified view counts across catalogue endpoints', async () => {
  const { published } = await insertCatalogueFixture();
  const { utcDay, dayMilliseconds } = require('../src/services/dailyStats.service');
  const today = utcDay(new Date());
  const dramas = [{ scopeId: published._id, views: 1200 }];
  await require('../src/models/DailyStats').create([
    { day: new Date(today.getTime() - 4 * dayMilliseconds), dramas },
    { day: today, dramas },
  ]);
  const event = { dramaId: published._id, episodeId: new mongoose.Types.ObjectId(), startedAt: today,
    viewerKey: 'viewer', viewerType: 'guest', durationSeconds: 60,
    expiresAt: new Date(today.getTime() + dayMilliseconds) };
  await require('../src/models/ViewEvent').create([
    { ...event, playbackId: 'view', qualifiedAt: new Date() },
    { ...event, playbackId: 'start' },
  ]);
  const home = (await request(app).get('/api/v1/home').expect(200)).body.data;
  for (const section of [home.banners, home.trending, home.byCategory[0].dramas]) {
    assert.equal(section[0].viewCount, 1201);
  }
  assert.equal(home.newReleases[0].viewCount, 0);
  for (const path of ['dramas', 'search?q=moon', 'home/trending']) {
    const result = await request(app).get('/api/v1/' + path).expect(200);
    assert.equal(result.body.data.items[0].viewCount, 1201);
  }
  const detail = await request(app).get('/api/v1/dramas/' + published.id).expect(200);
  assert.equal(detail.body.data.viewCount, 1201);
});

/** Verifies seed upserts are repeatable against MongoDB unique indexes. */
test('catalogue seed can run twice without duplicating MongoDB records', async () => {
  await seedDatabase({ connect: noopConnect, disconnect: noopDisconnect, nodeEnv: 'test' });
  await seedDatabase({ connect: noopConnect, disconnect: noopDisconnect, nodeEnv: 'test' });
  const [categoryCount, dramaCount, episodeCount, publishedDramaCount, readyEpisodeCount] = await Promise.all([
    Category.countDocuments(),
    Drama.countDocuments(),
    Episode.countDocuments(),
    Drama.countDocuments({ status: 'published' }),
    Episode.countDocuments({ status: 'ready' }),
  ]);

  assert.equal(categoryCount, 3);
  assert.equal(dramaCount, 5);
  assert.equal(episodeCount, 50);
  assert.equal(publishedDramaCount, 5);
  assert.equal(readyEpisodeCount, 50);
});

/** Creates active/inactive categories, published/unpublished dramas, and mixed episodes/history. */
async function insertCatalogueFixture() {
  const [romance, mystery, inactive] = await Category.create([
    { name: 'Romance', slug: 'romance', sortOrder: 1, isActive: true },
    { name: 'Mystery', slug: 'mystery', sortOrder: 2, isActive: true },
    { name: 'Inactive', slug: 'inactive', sortOrder: 3, isActive: false },
  ]);
  const [published, secondPublished, draft, hidden] = await Drama.create([
    {
      title: 'Moonlight Promise',
      coverUrl: '/covers/moonlight.jpg',
      categoryIds: [romance._id],
      tags: ['moon', 'romance'],
      status: 'published',
      publishedAt: new Date(Date.now() - 86400000),
    },
    {
      title: 'The Hidden Key',
      coverUrl: '/covers/key.jpg',
      categoryIds: [mystery._id],
      tags: ['mystery', 'secret'],
      status: 'published',
      publishedAt: new Date(Date.now() - 10 * 86400000),
    },
    {
      title: 'Moonlight Draft',
      categoryIds: [romance._id],
      tags: ['moon'],
      status: 'draft',
    },
    {
      title: 'Hidden Story',
      categoryIds: [inactive._id],
      tags: ['hidden'],
      status: 'hidden',
    },
  ]);
  const [other, first] = await Episode.create([
    { dramaId: secondPublished._id, episodeNumber: 1, status: 'ready' },
    { dramaId: published._id, episodeNumber: 1, status: 'ready' },
    { dramaId: published._id, episodeNumber: 2, status: 'ready' },
    { dramaId: published._id, episodeNumber: 3, status: 'processing' },
    { dramaId: published._id, episodeNumber: 4, status: 'hidden' },
    { dramaId: draft._id, episodeNumber: 1, status: 'ready' },
  ]);
  const userIds = Array.from({ length: 3 }, () => new mongoose.Types.ObjectId());
  await EpisodeLike.create([
    { userId: userIds[0], episodeId: first._id },
    { userId: userIds[1], episodeId: first._id },
    { userId: userIds[2], episodeId: other._id },
  ]);

  return { published, secondPublished, draft, hidden };
}

/** Provides a no-op connection hook for seed tests on the already-open test database. */
async function noopConnect() {}

/** Prevents seed tests from closing the shared temporary MongoDB connection. */
async function noopDisconnect() {}
