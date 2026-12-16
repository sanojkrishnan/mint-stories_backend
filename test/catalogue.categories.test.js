const assert = require('node:assert/strict');
const test = require('node:test');
const request = require('supertest');
const { createApp } = require('../src/app');
const { createCatalogueService } = require('../src/services/catalogue.service');
const { createFakeCatalogueModels } = require('../test-support/fakeCatalogueModels');

/** Builds an app with ordered active categories and one inactive category. */
function createTestApp() {
  const categories = [
    { _id: '000000000000000000000003', name: 'Mystery', slug: 'mystery', sortOrder: 3, isActive: true },
    { _id: '000000000000000000000001', name: 'Romance', slug: 'romance', sortOrder: 1, isActive: true },
    { _id: '000000000000000000000002', name: 'Hidden', slug: 'hidden', sortOrder: 2, isActive: false },
  ];
  const models = createFakeCatalogueModels({ categories });
  const catalogueService = createCatalogueService(models);

  return createApp({ catalogueService });
}

/** Verifies the categories endpoint returns only active categories in order. */
test('GET /api/v1/categories returns paginated active categories', async () => {
  const response = await request(createTestApp()).get('/api/v1/categories');

  assert.equal(response.status, 200);
  assert.equal(response.body.data.total, 2);
  assert.equal(response.body.data.limit, 20);
  assert.equal(response.body.data.items[0].slug, 'romance');
  assert.equal(response.body.data.items[1].slug, 'mystery');
});

/** Verifies category pagination applies its requested offset and page size. */
test('GET /api/v1/categories paginates category results', async () => {
  const response = await request(createTestApp()).get('/api/v1/categories?page=2&limit=1');

  assert.equal(response.status, 200);
  assert.equal(response.body.data.page, 2);
  assert.equal(response.body.data.items.length, 1);
  assert.equal(response.body.data.items[0].slug, 'mystery');
});
