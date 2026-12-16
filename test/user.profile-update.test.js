const assert = require('node:assert/strict');
const test = require('node:test');
const request = require('supertest');
const { createApp } = require('../src/app');
const { createAccessToken } = require('../src/services/token.service');
const { createFakeUserModels } = require('../test-support/fakeUserModels');

/** Builds an app with one profile record and a valid access token. */
function createTestContext() {
  const users = [{
    _id: '000000000000000000000001',
    type: 'registered',
    email: 'reader@example.com',
    googleId: 'private-provider-id',
    displayName: 'Reader',
    avatarUrl: '/avatars/old.jpg',
  }];
  const models = createFakeUserModels(users);
  const app = createApp({
    userModel: models.UserModel,
    favoriteModel: models.FavoriteModel,
    watchHistoryModel: models.WatchHistoryModel,
  });

  return { app, accessToken: createAccessToken(users[0]), models };
}

/** Verifies PUT /me updates allowed fields without changing account identity. */
test('PUT /api/v1/me updates display name and avatar for the current user', async () => {
  const { app, accessToken, models } = createTestContext();
  const response = await request(app)
    .put('/api/v1/me')
    .set('Authorization', `Bearer ${accessToken}`)
    .send({ displayName: 'New Name', avatarUrl: '/avatars/new.jpg' });

  assert.equal(response.status, 200);
  assert.equal(response.body.data.displayName, 'New Name');
  assert.equal(response.body.data.avatarUrl, '/avatars/new.jpg');
  assert.equal(models.users[0].email, 'reader@example.com');
  assert.equal(models.users[0].googleId, 'private-provider-id');
});

/** Verifies profile updates reject empty bodies and non-profile fields. */
test('PUT /api/v1/me rejects empty and unknown fields', async () => {
  const { app, accessToken } = createTestContext();
  const emptyResponse = await request(app)
    .put('/api/v1/me')
    .set('Authorization', `Bearer ${accessToken}`)
    .send({});
  const unknownResponse = await request(app)
    .put('/api/v1/me')
    .set('Authorization', `Bearer ${accessToken}`)
    .send({ type: 'registered' });

  assert.equal(emptyResponse.status, 400);
  assert.equal(unknownResponse.status, 400);
});
