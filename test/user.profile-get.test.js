const assert = require('node:assert/strict');
const test = require('node:test');
const request = require('supertest');
const { createApp } = require('../src/app');
const { createAccessToken } = require('../src/services/token.service');
const { createFakeUserModels } = require('../test-support/fakeUserModels');

/** Builds an app with one authenticated user for profile endpoint tests. */
function createTestContext() {
  const users = [{
    _id: '000000000000000000000001',
    type: 'registered',
    email: 'reader@example.com',
    googleId: 'private-provider-id',
    displayName: 'Reader',
    avatarUrl: '/avatars/reader.jpg',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-02T00:00:00Z'),
  }];
  const models = createFakeUserModels(users);
  const accessToken = createAccessToken(users[0]);
  const app = createApp({
    userModel: models.UserModel,
    favoriteModel: models.FavoriteModel,
    watchHistoryModel: models.WatchHistoryModel,
  });

  return { app, accessToken, models };
}

/** Verifies GET /me requires auth and returns only public profile fields. */
test('GET /api/v1/me requires authentication and returns the signed-in profile', async () => {
  const { app, accessToken, models } = createTestContext();
  const unauthenticated = await request(app).get('/api/v1/me');
  const response = await request(app)
    .get('/api/v1/me')
    .set('Authorization', `Bearer ${accessToken}`);

  assert.equal(unauthenticated.status, 401);
  assert.equal(response.status, 200);
  assert.equal(response.body.data.id, models.users[0]._id);
  assert.equal(response.body.data.email, 'reader@example.com');
  assert.equal(response.body.data.displayName, 'Reader');
  assert.equal('googleId' in response.body.data, false);
});
