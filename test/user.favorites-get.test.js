const assert = require('node:assert/strict');
const test = require('node:test');
const request = require('supertest');
const { createApp } = require('../src/app');
const { createAccessToken } = require('../src/services/token.service');
const { createFakeUserModels } = require('../test-support/fakeUserModels');

/** Builds an app with favorites belonging to two separate users. */
function createTestContext() {
  const users = [
    { _id: '000000000000000000000001', type: 'registered', email: 'reader@example.com' },
    { _id: '000000000000000000000002', type: 'registered', email: 'other@example.com' },
  ];
  const favorites = [
    { userId: users[0]._id, dramaId: '100000000000000000000001', createdAt: new Date('2026-01-01T00:00:00Z') },
    { userId: users[0]._id, dramaId: '100000000000000000000002', createdAt: new Date('2026-01-02T00:00:00Z') },
    { userId: users[1]._id, dramaId: '100000000000000000000003', createdAt: new Date('2026-01-03T00:00:00Z') },
  ];
  const models = createFakeUserModels(users, favorites);
  const app = createApp({
    userModel: models.UserModel,
    favoriteModel: models.FavoriteModel,
    watchHistoryModel: models.WatchHistoryModel,
  });

  return { app, accessToken: createAccessToken(users[0]) };
}

/** Verifies favorites are authenticated, user-scoped, and paginated. */
test('GET /api/v1/me/favorites lists only the current user favorites', async () => {
  const { app, accessToken } = createTestContext();
  const unauthorized = await request(app).get('/api/v1/me/favorites');
  const response = await request(app)
    .get('/api/v1/me/favorites?page=1&limit=1')
    .set('Authorization', `Bearer ${accessToken}`);

  assert.equal(unauthorized.status, 401);
  assert.equal(response.status, 200);
  assert.equal(response.body.data.total, 2);
  assert.equal(response.body.data.limit, 1);
  assert.equal(response.body.data.items.length, 1);
  assert.equal(response.body.data.items[0].dramaId, '100000000000000000000002');
});
