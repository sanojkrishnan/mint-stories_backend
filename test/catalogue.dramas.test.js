const assert = require('node:assert/strict');
const test = require('node:test');
const request = require('supertest');
const { createApp } = require('../src/app');
const { createCatalogueService } = require('../src/services/catalogue.service');
const { createFakeCatalogueModels } = require('../test-support/fakeCatalogueModels');

/** Builds an app with category-tagged published, draft, and hidden dramas. */
function createTestApp() {
  const categories = [
    { _id: '000000000000000000000001', name: 'Romance', slug: 'romance', sortOrder: 1, isActive: true },
    { _id: '000000000000000000000002', name: 'Mystery', slug: 'mystery', sortOrder: 2, isActive: true },
    { _id: '000000000000000000000003', name: 'Inactive', slug: 'inactive', sortOrder: 3, isActive: false },
  ];
  const dramas = [];

  for (let index = 1; index <= 25; index += 1) {
    dramas.push({
      _id: String(index).padStart(24, '0'),
      title: `Published Drama ${index}`,
      status: 'published',
      categoryIds: [index % 2 ? categories[0]._id : categories[1]._id],
      tags: [index % 2 ? 'love' : 'mystery'],
      publishedAt: new Date(2026, 0, index),
    });
  }

  dramas.push({
    _id: 'f00000000000000000000001',
    title: 'Draft Drama',
    status: 'draft',
    categoryIds: [categories[0]._id],
    tags: ['love'],
  });
  dramas.push({
    _id: 'f00000000000000000000002',
    title: 'Hidden Drama',
    status: 'hidden',
    categoryIds: [categories[0]._id],
    tags: ['love'],
  });

  const models = createFakeCatalogueModels({ categories, dramas });
  const catalogueService = createCatalogueService(models);

  return createApp({ catalogueService });
}

/** Verifies category and tag filters return published dramas only. */
test('GET /api/v1/dramas filters by active category and tag', async () => {
  const response = await request(createTestApp()).get('/api/v1/dramas?category=romance&tag=love');

  assert.equal(response.status, 200);
  assert.equal(response.body.data.total, 13);
  assert.equal(response.body.data.items.length, 13);
  for (const drama of response.body.data.items) {
    assert.equal(drama.status, 'published');
    assert.ok(drama.categoryIds.includes('000000000000000000000001'));
    assert.ok(drama.tags.includes('love'));
  }
});

/** Verifies drama lists default to twenty rows and paginate deterministically. */
test('GET /api/v1/dramas paginates with a default size of twenty', async () => {
  const app = createTestApp();
  const firstPage = await request(app).get('/api/v1/dramas');
  const secondPage = await request(app).get('/api/v1/dramas?page=2');

  assert.equal(firstPage.status, 200);
  assert.equal(firstPage.body.data.limit, 20);
  assert.equal(firstPage.body.data.total, 25);
  assert.equal(firstPage.body.data.items.length, 20);
  assert.equal(secondPage.body.data.items.length, 5);
});

/** Verifies inactive or unknown categories return an empty published list. */
test('GET /api/v1/dramas returns no results for inactive categories', async () => {
  const response = await request(createTestApp()).get('/api/v1/dramas?category=inactive');

  assert.equal(response.status, 200);
  assert.equal(response.body.data.total, 0);
  assert.deepEqual(response.body.data.items, []);
});
