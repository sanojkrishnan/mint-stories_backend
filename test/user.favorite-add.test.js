const assert = require('node:assert/strict');
const test = require('node:test');
const request = require('supertest');
const { createApp } = require('../src/app');
const { createAccessToken } = require('../src/services/token.service');
const { createFakeUserModels } = require('../test-support/fakeUserModels');

/** Builds an authenticated test app with an initially empty favorite list. */
function createTestContext() {
  const users = [{ _id: '000000000000000000000001', type: 'registered' }];
  const models = createFakeUserModels(users);
  const app = createApp({
    userModel: models.UserModel,
    favoriteModel: models.FavoriteModel,
    watchHistoryModel: models.WatchHistoryModel,
  });

  return { app, accessToken: createAccessToken(users[0]), models };
}

/** Verifies repeated authenticated favorite additions remain idempotent. */
test('POST /api/v1/favorites/:dramaId does not create duplicate favorites', async () => {
  const { app, accessToken, models } = createTestContext();
  const path = '/api/v1/favorites/100000000000000000000001';
  const unauthorized = await request(app).post(path);
  const firstResponse = await request(app)
    .post(path)
    .set('Authorization', `Bearer ${accessToken}`);
  const repeatedResponse = await request(app)
    .post(path)
    .set('Authorization', `Bearer ${accessToken}`);

  assert.equal(unauthorized.status, 401);
  assert.equal(firstResponse.status, 200);
  assert.equal(repeatedResponse.status, 200);
  assert.equal(models.favorites.length, 1);
  assert.equal(firstResponse.body.data.favorite._id, repeatedResponse.body.data.favorite._id);
});

/** Verifies favorite creation rejects malformed drama identifiers. */
test('POST /api/v1/favorites/:dramaId validates the drama identifier', async () => {
  const { app, accessToken } = createTestContext();
  const response = await request(app)
    .post('/api/v1/favorites/not-an-id')
    .set('Authorization', `Bearer ${accessToken}`);

  assert.equal(response.status, 400);
  assert.equal(response.body.code, 'VALIDATION_ERROR');
});
