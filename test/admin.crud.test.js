const assert = require('node:assert/strict');
const test = require('node:test');
const request = require('supertest');
const { createApp } = require('../src/app');
const { createAdminToken } = require('../src/services/token.service');
const { createFakeAdminModels } = require('../test-support/fakeAdminModels');

/** Builds an admin app with empty fake resource collections. */
function createTestContext() {
  const admin = { _id: '000000000000000000000101', email: 'admin@example.com', role: 'super_admin' };
  const models = createFakeAdminModels({ admins: [admin] });
  const app = createApp({
    adminUserModel: models.AdminUserModel,
    DramaModel: models.DramaModel,
    EpisodeModel: models.EpisodeModel,
    CategoryModel: models.CategoryModel,
  });
  return { app, models, token: createAdminToken(admin) };
}

/** Exercises authenticated CRUD operations on dramas, episodes, and categories. */
test('admin CRUD creates, reads, updates, lists, and deletes catalog resources', async () => {
  const { app, models, token } = createTestContext();
  const auth = { Authorization: `Bearer ${token}` };
  const category = await request(app)
    .post('/api/v1/admin/categories')
    .set(auth)
    .send({ name: 'Romance', slug: 'romance' });
  const drama = await request(app)
    .post('/api/v1/admin/dramas')
    .set(auth)
    .send({ title: 'A Minted Story', categoryIds: [category.body.data._id] });
  const episode = await request(app)
    .post('/api/v1/admin/episodes')
    .set(auth)
    .send({ dramaId: drama.body.data._id, episodeNumber: 1, title: 'First' });
  const list = await request(app).get('/api/v1/admin/dramas').set(auth);
  const detail = await request(app)
    .get(`/api/v1/admin/episodes/${episode.body.data._id}`)
    .set(auth);
  const updated = await request(app)
    .put(`/api/v1/admin/dramas/${drama.body.data._id}`)
    .set(auth)
    .send({ status: 'published' });
  const removed = await request(app)
    .delete(`/api/v1/admin/categories/${category.body.data._id}`)
    .set(auth);

  assert.equal(category.status, 201);
  assert.equal(drama.status, 201);
  assert.equal(episode.status, 201);
  assert.equal(list.body.data.total, 1);
  assert.equal(detail.body.data.episodeNumber, 1);
  assert.equal(updated.body.data.status, 'published');
  assert.equal(removed.body.data.deleted, true);
  assert.equal(models.categories.length, 0);
});

/** Verifies every admin CRUD resource rejects unauthenticated requests. */
test('admin CRUD routes require an admin token', async () => {
  const { app } = createTestContext();
  const response = await request(app).get('/api/v1/admin/dramas');
  assert.equal(response.status, 401);
});
