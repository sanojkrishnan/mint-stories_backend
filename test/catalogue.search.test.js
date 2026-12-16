const assert = require('node:assert/strict');
const test = require('node:test');
const request = require('supertest');
const { createApp } = require('../src/app');
const { createCatalogueService } = require('../src/services/catalogue.service');
const { createFakeCatalogueModels } = require('../test-support/fakeCatalogueModels');

/** Builds an app with published title/tag matches and an unpublished match. */
function createTestApp() {
  const dramas = [
    {
      _id: '100000000000000000000001', title: 'Moonlight Promise', tags: ['romance'],
      status: 'published', publishedAt: new Date('2026-02-01T00:00:00Z'),
    },
    {
      _id: '100000000000000000000002', title: 'The Hidden Key', tags: ['Moonlight'],
      status: 'published', publishedAt: new Date('2026-01-01T00:00:00Z'),
    },
    { _id: '100000000000000000000003', title: 'Moonlight Draft', tags: ['romance'], status: 'draft' },
  ];
  const models = createFakeCatalogueModels({ dramas });
  const catalogueService = createCatalogueService(models);

  return createApp({ catalogueService });
}

/** Verifies search matches published drama titles and tags case-insensitively. */
test('GET /api/v1/search searches published titles and tags', async () => {
  const response = await request(createTestApp()).get('/api/v1/search?q=moonlight');

  assert.equal(response.status, 200);
  assert.equal(response.body.data.total, 2);
  assert.equal(response.body.data.items[0].title, 'Moonlight Promise');
  assert.equal(response.body.data.items[1].title, 'The Hidden Key');
  for (const drama of response.body.data.items) {
    assert.equal(drama.status, 'published');
  }
});

/** Verifies search escapes regex metacharacters in user input. */
test('GET /api/v1/search treats query characters as literal text', async () => {
  const response = await request(createTestApp()).get('/api/v1/search?q=Moon.*');

  assert.equal(response.status, 200);
  assert.equal(response.body.data.total, 0);
});

/** Verifies search validates the required query and paginates its output. */
test('GET /api/v1/search requires a query and enforces page sizing', async () => {
  const app = createTestApp();
  const missingQuery = await request(app).get('/api/v1/search');
  const invalidPage = await request(app).get('/api/v1/search?q=moon&page=0');

  assert.equal(missingQuery.status, 400);
  assert.equal(invalidPage.status, 400);
});
