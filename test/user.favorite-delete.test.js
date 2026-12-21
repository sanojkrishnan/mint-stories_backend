const assert = require('node:assert/strict');
const test = require('node:test');
const request = require('supertest');
const { createApp } = require('../src/app');
const { createAccessToken } = require('../src/services/token.service');
const { createFakeUserModels } = require('../test-support/fakeUserModels');

/** Builds a test app with one user favorite and another user's favorite. */
function createTestContext() {
  const users = [
    { _id: '000000000000000000000001', type: 'registered' },
    { _id: '000000000000000000000002', type: 'registered' },
  ];
  const dramaId = '100000000000000000000001';
  const favorites = [
    { userId: users[0]._id, dramaId, createdAt: new Date() },
    { userId: users[1]._id, dramaId, createdAt: new Date() },
  ];
  const models = createFakeUserModels(users, favorites);
  const app = createApp({
    userModel: models.UserModel,
    favoriteModel: models.FavoriteModel,
    watchHistoryModel: models.WatchHistoryModel,
  });

  return { app, accessToken: createAccessToken(users[0]), dramaId, models };
}

/** Verifies DELETE removes only the authenticated user's favorite. */
test('DELETE /api/v1/favorites/:dramaId removes a user-scoped favorite', async () => {
  const { app, accessToken, dramaId, models } = createTestContext();
  const response = await request(app)
    .delete(`/api/v1/favorites/${dramaId}`)
    .set('Authorization', `Bearer ${accessToken}`);

  assert.equal(response.status, 200);
  assert.equal(response.body.data.favorite, false);
  assert.equal(response.body.data.removed, true);
  assert.ok(models.favorites[0].removedAt instanceof Date);
  assert.equal(models.favorites[1].userId, '000000000000000000000002');
});

/** Verifies repeat deletion is idempotent and still requires authentication. */
test('DELETE /api/v1/favorites/:dramaId is idempotent and authenticated', async () => {
  const { app, accessToken, dramaId } = createTestContext();
  const path = `/api/v1/favorites/${dramaId}`;
  await request(app).delete(path).set('Authorization', `Bearer ${accessToken}`);
  const repeated = await request(app).delete(path).set('Authorization', `Bearer ${accessToken}`);
  const unauthorized = await request(app).delete(path);

  assert.equal(repeated.status, 200);
  assert.equal(repeated.body.data.removed, false);
  assert.equal(unauthorized.status, 401);
});
