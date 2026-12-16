const assert = require('node:assert/strict');
const test = require('node:test');
const request = require('supertest');
const { createApp } = require('../src/app');
const { createCatalogueService } = require('../src/services/catalogue.service');
const { createFakeCatalogueModels } = require('../test-support/fakeCatalogueModels');

const publishedDramaId = '100000000000000000000001';
const draftDramaId = '100000000000000000000002';

/** Builds an app with a published parent and ready, processing, and hidden episodes. */
function createTestApp() {
  const dramas = [
    { _id: publishedDramaId, title: 'Published', status: 'published' },
    { _id: draftDramaId, title: 'Draft', status: 'draft' },
  ];
  const episodes = [];

  for (let episodeNumber = 1; episodeNumber <= 25; episodeNumber += 1) {
    episodes.push({
      _id: String(episodeNumber).padStart(24, '0'),
      dramaId: publishedDramaId,
      episodeNumber,
      status: episodeNumber <= 22 ? 'ready' : episodeNumber === 23 ? 'processing' : 'hidden',
    });
  }

  const models = createFakeCatalogueModels({ dramas, episodes });
  const catalogueService = createCatalogueService(models);

  return createApp({ catalogueService });
}

/** Verifies episode listing includes only ready episodes and defaults to twenty. */
test('GET /api/v1/dramas/:dramaId/episodes returns ready episodes', async () => {
  const response = await request(createTestApp())
    .get(`/api/v1/dramas/${publishedDramaId}/episodes`);

  assert.equal(response.status, 200);
  assert.equal(response.body.data.total, 22);
  assert.equal(response.body.data.limit, 20);
  assert.equal(response.body.data.items.length, 20);
  assert.equal(response.body.data.items[0].episodeNumber, 1);
  assert.equal(response.body.data.items[19].episodeNumber, 20);
  for (const episode of response.body.data.items) {
    assert.equal(episode.status, 'ready');
  }
});

/** Verifies episode list pagination returns the remaining ready episodes. */
test('GET /api/v1/dramas/:dramaId/episodes paginates ready episodes', async () => {
  const response = await request(createTestApp())
    .get(`/api/v1/dramas/${publishedDramaId}/episodes?page=2&limit=5`);

  assert.equal(response.status, 200);
  assert.equal(response.body.data.items.length, 5);
  assert.equal(response.body.data.items[0].episodeNumber, 6);
  assert.equal(response.body.data.items[4].episodeNumber, 10);
});

/** Verifies draft drama episodes remain unavailable from the public endpoint. */
test('GET /api/v1/dramas/:dramaId/episodes hides episodes under a draft drama', async () => {
  const response = await request(createTestApp())
    .get(`/api/v1/dramas/${draftDramaId}/episodes`);

  assert.equal(response.status, 404);
  assert.equal(response.body.code, 'DRAMA_NOT_FOUND');
});
