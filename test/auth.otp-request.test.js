const assert = require('node:assert/strict');
const test = require('node:test');
const request = require('supertest');
const { createApp } = require('../src/app');
const { createAuthService } = require('../src/services/auth.service');
const { verifyOtpCode } = require('../src/services/token.service');
const { createFakeModels } = require('../test-support/fakeModels');

/** Builds a test app with in-memory models and a captured email sender. */
function createTestContext() {
  const models = createFakeModels();
  const sentMessages = [];
  const email = {
    /** Captures the email request without writing an OTP to test output. */
    async sendOtp(emailAddress, code) {
      sentMessages.push({ emailAddress, code });
    },
  };
  const authService = createAuthService({ ...models, email });
  const app = createApp({ authService, userModel: models.UserModel });
  return { app, models, sentMessages };
}

/** Verifies request normalizes email and stores only a five-minute HMAC. */
test('POST /api/v1/auth/otp/request validates email and stores a hashed code', async () => {
  const { app, models, sentMessages } = createTestContext();
  const response = await request(app)
    .post('/api/v1/auth/otp/request')
    .send({ email: 'Reader@Example.com' });

  assert.equal(response.status, 202);
  assert.equal(response.body.success, true);
  assert.equal(response.body.data.expiresIn, 300);
  assert.equal(models.otpCodes.length, 1);
  assert.equal(sentMessages.length, 1);
  assert.equal(models.otpCodes[0].email, 'reader@example.com');
  assert.equal(models.otpCodes[0].attempts, 0);
  assert.notEqual(models.otpCodes[0].codeHash, sentMessages[0].code);
  assert.equal(
    verifyOtpCode('reader@example.com', sentMessages[0].code, models.otpCodes[0].codeHash),
    true,
  );
  assert.ok(models.otpCodes[0].expiresAt.getTime() > Date.now());
  assert.ok(models.otpCodes[0].expiresAt.getTime() <= Date.now() + 5 * 60 * 1000);
});

/** Verifies malformed email addresses are rejected before storage or delivery. */
test('POST /api/v1/auth/otp/request rejects malformed email addresses', async () => {
  const { app, models, sentMessages } = createTestContext();
  const response = await request(app)
    .post('/api/v1/auth/otp/request')
    .send({ email: 'not-an-email' });

  assert.equal(response.status, 400);
  assert.equal(response.body.code, 'VALIDATION_ERROR');
  assert.equal(models.otpCodes.length, 0);
  assert.equal(sentMessages.length, 0);
});
