const assert = require('node:assert/strict');
const test = require('node:test');
const request = require('supertest');
const { createApp } = require('../src/app');
const { createCatalogueService } = require('../src/services/catalogue.service');
const { createFakeCatalogueModels } = require('../test-support/fakeCatalogueModels');

/** Builds an app with active/inactive categories and published/unpublished dramas. */
function createTestApp() {
  const categories = [
    { _id: '000000000000000000000001', name: 'Romance', slug: 'romance', sortOrder: 1, isActive: true },
    { _id: '000000000000000000000002', name: 'Hidden', slug: 'hidden', sortOrder: 2, isActive: false },
  ];
  const dramas = [
    {
      _id: '100000000000000000000001', title: 'A New Story', status: 'published',
      coverUrl: '/covers/new-story.jpg', categoryIds: [categories[0]._id],
      publishedAt: new Date(Date.now() - 86400000),
    },
    {
      _id: '100000000000000000000003', title: 'Loved Story', status: 'published',
      coverUrl: '/covers/loved-story.jpg', categoryIds: [categories[0]._id],
      publishedAt: new Date(Date.now() - 10 * 86400000),
    },
    { _id: '100000000000000000000002', title: 'Draft Story', status: 'draft', categoryIds: [categories[0]._id] },
  ];
  const models = createFakeCatalogueModels({ categories, dramas, trending: [dramas[1], dramas[0]] });
  const catalogueService = createCatalogueService(models);

  return createApp({ catalogueService });
}

/** Verifies the homepage exposes published sections and active categories only. */
test('GET /api/v1/home returns public homepage sections', async () => {
  const response = await request(createTestApp()).get('/api/v1/home');

  assert.equal(response.status, 200);
  assert.equal(response.body.success, true);
  assert.equal(response.body.data.banners.length, 1);
  assert.equal(response.body.data.banners[0].title, 'A New Story');
  assert.equal(response.body.data.trending.length, 2);
  assert.equal(response.body.data.trending[0].title, 'Loved Story');
  assert.equal(response.body.data.newReleases.length, 1);
  assert.equal(response.body.data.newReleases[0].status, 'published');
  assert.equal(response.body.data.byCategory.length, 1);
  assert.equal(response.body.data.byCategory[0].dramas.length, 2);
});

/** Verifies the homepage limit query is validated before reaching the service. */
test('GET /api/v1/home rejects invalid limits', async () => {
  const response = await request(createTestApp()).get('/api/v1/home?limit=0');

  assert.equal(response.status, 400);
  assert.equal(response.body.code, 'VALIDATION_ERROR');
});
