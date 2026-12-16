const assert = require('node:assert/strict');
const test = require('node:test');
const request = require('supertest');
const { createApp } = require('../src/app');
const { createAccessToken } = require('../src/services/token.service');
const { createFakeUserModels } = require('../test-support/fakeUserModels');

/** Builds a test app with history for two users. */
function createTestContext() {
  const users = [
    { _id: '000000000000000000000001', type: 'registered' },
    { _id: '000000000000000000000002', type: 'registered' },
  ];
  const watchHistory = [
    { userId: users[0]._id, dramaId: '100000000000000000000001', updatedAt: new Date('2025-01-01') },
    { userId: users[0]._id, dramaId: '100000000000000000000002', updatedAt: new Date('2025-01-02') },
    { userId: users[1]._id, dramaId: '100000000000000000000003', updatedAt: new Date('2025-01-03') },
  ];
  const models = createFakeUserModels(users, [], watchHistory);
  const app = createApp({
    userModel: models.UserModel,
    favoriteModel: models.FavoriteModel,
    watchHistoryModel: models.WatchHistoryModel,
  });

  return { app, accessToken: createAccessToken(users[0]), models };
}

/** Verifies GET history is authenticated, user-scoped, and paginated. */
test('GET /api/v1/me/history lists only the current user history', async () => {
  const { app, accessToken } = createTestContext();
  const response = await request(app)
    .get('/api/v1/me/history?page=1&limit=1')
    .set('Authorization', `Bearer ${accessToken}`);

  assert.equal(response.status, 200);
  assert.equal(response.body.data.total, 2);
  assert.equal(response.body.data.pages, 2);
  assert.equal(response.body.data.items.length, 1);
  assert.equal(response.body.data.items[0].dramaId, '100000000000000000000002');
});

/** Verifies GET history rejects missing authentication. */
test('GET /api/v1/me/history requires authentication', async () => {
  const { app } = createTestContext();
  const response = await request(app).get('/api/v1/me/history');

  assert.equal(response.status, 401);
});
