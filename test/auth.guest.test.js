const assert = require('node:assert/strict');
const test = require('node:test');
const request = require('supertest');
const { createApp } = require('../src/app');
const { createAuthService } = require('../src/services/auth.service');
const { hashRefreshToken } = require('../src/services/token.service');
const { createFakeModels } = require('../test-support/fakeModels');

/** Builds an app and fake persistence for one isolated auth endpoint test. */
function createTestContext() {
  const models = createFakeModels();
  const authService = createAuthService(models);
  const app = createApp({ authService, userModel: models.UserModel });
  return { app, models };
}

/** Verifies guest creation and refresh-token hashing at the HTTP boundary. */
test('POST /api/v1/auth/guest creates a guest and stores only a refresh-token hash', async () => {
  const { app, models } = createTestContext();
  const response = await request(app).post('/api/v1/auth/guest').send({});

  assert.equal(response.status, 201);
  assert.equal(response.body.success, true);
  assert.equal(response.body.data.user.type, 'guest');
  assert.equal(typeof response.body.data.accessToken, 'string');
  assert.equal(typeof response.body.data.refreshToken, 'string');
  assert.equal(response.body.data.expiresIn, 900);
  assert.equal(models.users.length, 1);
  assert.equal(models.refreshTokens.length, 1);
  assert.equal(models.refreshTokens[0].tokenHash, hashRefreshToken(response.body.data.refreshToken));
  assert.notEqual(models.refreshTokens[0].tokenHash, response.body.data.refreshToken);
});

/** Verifies strict Joi validation rejects unknown guest request fields. */
test('POST /api/v1/auth/guest rejects unexpected body fields', async () => {
  const { app } = createTestContext();
  const response = await request(app).post('/api/v1/auth/guest').send({ type: 'registered' });

  assert.equal(response.status, 400);
  assert.equal(response.body.code, 'VALIDATION_ERROR');
});
