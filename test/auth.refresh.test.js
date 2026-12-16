const assert = require('node:assert/strict');
const test = require('node:test');
const request = require('supertest');
const { createApp } = require('../src/app');
const { createAuthService } = require('../src/services/auth.service');
const { createFakeModels } = require('../test-support/fakeModels');

/** Builds an app and in-memory models for one refresh endpoint test. */
function createTestContext() {
  const models = createFakeModels();
  const authService = createAuthService(models);
  return { app: createApp({ authService, userModel: models.UserModel }), models };
}

/** Verifies refresh consumes the previous token and stores only its replacement hash. */
test('POST /api/v1/auth/refresh rotates a valid refresh token', async () => {
  const { app, models } = createTestContext();
  const guestResponse = await request(app).post('/api/v1/auth/guest').send({});
  const previousRefreshToken = guestResponse.body.data.refreshToken;
  const response = await request(app)
    .post('/api/v1/auth/refresh')
    .send({ refreshToken: previousRefreshToken });

  assert.equal(response.status, 200);
  assert.equal(response.body.success, true);
  assert.notEqual(response.body.data.refreshToken, previousRefreshToken);
  assert.equal(models.refreshTokens.length, 1);
  assert.notEqual(models.refreshTokens[0].tokenHash, previousRefreshToken);
});

/** Verifies refresh rejects a token that has no matching active record. */
test('POST /api/v1/auth/refresh rejects an unknown refresh token', async () => {
  const { app } = createTestContext();
  const response = await request(app)
    .post('/api/v1/auth/refresh')
    .send({ refreshToken: 'x'.repeat(43) });

  assert.equal(response.status, 401);
  assert.equal(response.body.code, 'INVALID_REFRESH_TOKEN');
});
