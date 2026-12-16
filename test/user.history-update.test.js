const assert = require('node:assert/strict');
const test = require('node:test');
const request = require('supertest');
const { createApp } = require('../src/app');
const { createAccessToken } = require('../src/services/token.service');
const { createFakeUserModels } = require('../test-support/fakeUserModels');

/** Builds an authenticated test app with two users and one existing history row. */
function createTestContext() {
  const users = [
    { _id: '000000000000000000000001', type: 'registered' },
    { _id: '000000000000000000000002', type: 'registered' },
  ];
  const dramaId = '100000000000000000000001';
  const watchHistory = [{
    _id: '200000000000000000000001',
    userId: users[0]._id,
    dramaId,
    lastEpisodeNumber: 1,
    positionSeconds: 12,
    updatedAt: new Date('2025-01-01'),
  }];
  const models = createFakeUserModels(users, [], watchHistory);
  const app = createApp({
    userModel: models.UserModel,
    favoriteModel: models.FavoriteModel,
    watchHistoryModel: models.WatchHistoryModel,
  });

  return { app, accessToken: createAccessToken(users[0]), dramaId, models };
}

/** Verifies repeated history saves update one record for the user and drama. */
test('PUT /api/v1/history upserts one user/drama history record', async () => {
  const { app, accessToken, dramaId, models } = createTestContext();
  const response = await request(app)
    .put('/api/v1/history')
    .set('Authorization', `Bearer ${accessToken}`)
    .send({ dramaId, lastEpisodeNumber: 4, positionSeconds: 83.5 });
  const repeated = await request(app)
    .put('/api/v1/history')
    .set('Authorization', `Bearer ${accessToken}`)
    .send({ dramaId, lastEpisodeNumber: 5, positionSeconds: 2 });

  assert.equal(response.status, 200);
  assert.equal(repeated.status, 200);
  assert.equal(models.watchHistory.length, 1);
  assert.equal(models.watchHistory[0].lastEpisodeNumber, 5);
  assert.equal(models.watchHistory[0].positionSeconds, 2);
  assert.equal(models.watchHistory[0].userId, '000000000000000000000001');
});

/** Verifies history saves require authentication and reject malformed values. */
test('PUT /api/v1/history requires authentication and validates its body', async () => {
  const { app, accessToken, dramaId } = createTestContext();
  const body = { dramaId, lastEpisodeNumber: 0, positionSeconds: -1 };
  const unauthorized = await request(app).put('/api/v1/history').send(body);
  const invalid = await request(app)
    .put('/api/v1/history')
    .set('Authorization', `Bearer ${accessToken}`)
    .send(body);

  assert.equal(unauthorized.status, 401);
  assert.equal(invalid.status, 400);
});
