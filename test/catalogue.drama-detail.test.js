const assert = require('node:assert/strict');
const test = require('node:test');
const request = require('supertest');
const { createApp } = require('../src/app');
const { createCatalogueService } = require('../src/services/catalogue.service');
const { createFakeCatalogueModels } = require('../test-support/fakeCatalogueModels');

const publishedDramaId = '100000000000000000000001';
const draftDramaId = '100000000000000000000002';

/** Builds an app with one published drama and one non-public drama. */
function createTestApp() {
  const dramas = [
    { _id: publishedDramaId, title: 'Published', status: 'published', tags: ['sample'] },
    { _id: draftDramaId, title: 'Draft', status: 'draft', tags: ['sample'] },
  ];
  const models = createFakeCatalogueModels({ dramas });
  const catalogueService = createCatalogueService(models);

  return createApp({ catalogueService });
}

/** Verifies drama detail returns the requested published record. */
test('GET /api/v1/dramas/:dramaId returns a published drama', async () => {
  const response = await request(createTestApp()).get(`/api/v1/dramas/${publishedDramaId}`);

  assert.equal(response.status, 200);
  assert.equal(response.body.data._id, publishedDramaId);
  assert.equal(response.body.data.status, 'published');
});

/** Verifies draft and unknown drama identifiers are not publicly visible. */
test('GET /api/v1/dramas/:dramaId hides draft and missing dramas', async () => {
  const app = createTestApp();
  const draftResponse = await request(app).get(`/api/v1/dramas/${draftDramaId}`);
  const missingResponse = await request(app).get('/api/v1/dramas/200000000000000000000001');

  assert.equal(draftResponse.status, 404);
  assert.equal(draftResponse.body.code, 'DRAMA_NOT_FOUND');
  assert.equal(missingResponse.status, 404);
});

/** Verifies malformed drama identifiers are rejected before database lookup. */
test('GET /api/v1/dramas/:dramaId validates the identifier format', async () => {
  const response = await request(createTestApp()).get('/api/v1/dramas/not-an-id');

  assert.equal(response.status, 400);
  assert.equal(response.body.code, 'VALIDATION_ERROR');
});
