const assert = require('node:assert/strict');
const test = require('node:test');
const request = require('supertest');
const { createApp } = require('../src/app');
const { createAuthService } = require('../src/services/auth.service');
const { createFakeModels } = require('../test-support/fakeModels');

/** Builds an app and in-memory models for one logout endpoint test. */
function createTestContext() {
  const models = createFakeModels();
  const authService = createAuthService(models);
  return { app: createApp({ authService, userModel: models.UserModel }), models };
}

/** Verifies logout revokes the stored refresh-token hash. */
test('POST /api/v1/auth/logout revokes the supplied refresh token', async () => {
  const { app, models } = createTestContext();
  const guestResponse = await request(app).post('/api/v1/auth/guest').send({});
  const refreshToken = guestResponse.body.data.refreshToken;
  const response = await request(app)
    .post('/api/v1/auth/logout')
    .send({ refreshToken });

  assert.equal(response.status, 200);
  assert.equal(response.body.data.loggedOut, true);
  assert.equal(models.refreshTokens.length, 0);
});

/** Verifies logout stays idempotent for an unknown refresh token. */
test('POST /api/v1/auth/logout succeeds for an unknown refresh token', async () => {
  const { app } = createTestContext();
  const response = await request(app)
    .post('/api/v1/auth/logout')
    .send({ refreshToken: 'x'.repeat(43) });

  assert.equal(response.status, 200);
  assert.equal(response.body.data.loggedOut, true);
});
