const assert = require('node:assert/strict');
const test = require('node:test');
const request = require('supertest');
const { createApp } = require('../src/app');
const { createCatalogueService } = require('../src/services/catalogue.service');
const { createFakeCatalogueModels } = require('../test-support/fakeCatalogueModels');

/** Creates an empty catalogue app for pagination validation checks. */
function createTestApp() {
  const catalogueService = createCatalogueService(createFakeCatalogueModels());
  return createApp({ catalogueService });
}

/** Verifies every public catalogue list rejects limits above fifty. */
test('catalogue list endpoints enforce a maximum page size of fifty', async () => {
  const app = createTestApp();
  const responses = await Promise.all([
    request(app).get('/api/v1/categories?limit=51'),
    request(app).get('/api/v1/dramas?limit=51'),
    request(app).get('/api/v1/search?q=sample&limit=51'),
    request(app).get('/api/v1/home?limit=51'),
    request(app).get('/api/v1/dramas/100000000000000000000001/episodes?limit=51'),
  ]);

  for (const response of responses) {
    assert.equal(response.status, 400);
    assert.equal(response.body.code, 'VALIDATION_ERROR');
  }
});
