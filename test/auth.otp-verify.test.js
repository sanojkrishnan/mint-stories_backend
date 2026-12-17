const assert = require('node:assert/strict');
const test = require('node:test');
const request = require('supertest');
const { createApp } = require('../src/app');
const { createAuthService } = require('../src/services/auth.service');
const { createAuthMiddleware } = require('../src/middleware/auth.middleware');
const { createAccessToken } = require('../src/services/token.service');
const { createFakeModels } = require('../test-support/fakeModels');

/** Builds a test app with in-memory models and an email code capture. */
function createTestContext() {
  const models = createFakeModels();
  const sentMessages = [];
  const email = {
    /** Captures OTP delivery data without logging secrets. */
    async sendOtp(emailAddress, code) {
      sentMessages.push({ emailAddress, code });
    },
  };
  const authService = createAuthService({ ...models, email });
  const app = createApp({ authService, userModel: models.UserModel });
  return { app, models, sentMessages };
}

// Substitute only the external Google signature check and exercise the full OTP exchange.
test('Google login requires the configured audience and OTP before granting Mint Coins', async context => {
  const { OAuth2Client } = require('google-auth-library');
  const { app, models, sentMessages } = createTestContext();
  const previous = process.env.GOOGLE_WEB_CLIENT_ID;
  // Restore local settings without copying credentials into the test.
  context.after(() => {
    if (previous === undefined) delete process.env.GOOGLE_WEB_CLIENT_ID;
    else process.env.GOOGLE_WEB_CLIENT_ID = previous;
  });
  const idToken = 'test-identity';
  const email = 'google@example.com';
  delete process.env.GOOGLE_WEB_CLIENT_ID;
  await request(app).post('/api/v1/auth/google').send({ idToken }).expect(503);
  process.env.GOOGLE_WEB_CLIENT_ID = 'test.apps.googleusercontent.com';
  // Provide the same verified identity on both requests.
  context.mock.method(OAuth2Client.prototype, 'verifyIdToken', async options => {
    assert.equal(options.audience, process.env.GOOGLE_WEB_CLIENT_ID);
    assert.equal(options.idToken, idToken);
    return { getPayload: () => ({ email, email_verified: true, sub: 'google-user', name: 'Sam' }) };
  });
  const guest = await request(app).post('/api/v1/auth/guest').send({}).expect(201);
  const bearer = 'Bearer ' + guest.body.data.accessToken;
  const profile = await request(app).get('/api/v1/me').set('Authorization', bearer).expect(200);
  assert.equal(profile.body.data.googleWebClientId, process.env.GOOGLE_WEB_CLIENT_ID);
  const challenge = await request(app).post('/api/v1/auth/google').send({ idToken }).expect(202);
  assert.deepEqual(challenge.body.data, { email });
  assert.equal(models.users[0].type, 'guest');
  await request(app).post('/api/v1/auth/otp/verify').set('Authorization', bearer)
    .send({ email, idToken, code: sentMessages[0].code }).expect(200);
  assert.equal(models.users[0].displayName, 'Sam');
  assert.equal(models.users[0].googleId, 'google-user');
  assert.equal(models.users[0].coins, 100);
});

/** Requests an OTP and returns the captured code for an isolated test case. */
async function requestTestCode(app, sentMessages, emailAddress = 'reader@example.com') {
  await request(app).post('/api/v1/auth/otp/request').send({ email: emailAddress });
  return sentMessages[sentMessages.length - 1].code;
}

/** Verifies OTP login creates a registered account and consumes its one-time code. */
test('POST /api/v1/auth/otp/verify creates a registered user and consumes the code', async () => {
  const { app, models, sentMessages } = createTestContext();
  const code = await requestTestCode(app, sentMessages);
  const response = await request(app)
    .post('/api/v1/auth/otp/verify')
    .send({ email: 'reader@example.com', code });

  assert.equal(response.status, 200);
  assert.equal(response.body.data.user.type, 'registered');
  assert.equal(response.body.data.user.email, 'reader@example.com');
  assert.equal(models.users.length, 1);
  assert.equal(models.refreshTokens.length, 1);
  assert.equal(models.otpCodes.length, 0);
});

/** Verifies an authenticated guest upgrades in place and retains its user data. */
test('POST /api/v1/auth/otp/verify upgrades the current guest without losing data', async () => {
  const { app, models, sentMessages } = createTestContext();
  const guestResponse = await request(app).post('/api/v1/auth/guest').send({});
  const guest = models.users[0];
  guest.favorites = ['favorite-a'];
  guest.watchHistory = [{ dramaId: 'drama-a', positionSeconds: 42 }];
  const guestId = guest._id;
  const code = await requestTestCode(app, sentMessages, 'reader@example.com');
  const response = await request(app)
    .post('/api/v1/auth/otp/verify')
    .set('Authorization', `Bearer ${guestResponse.body.data.accessToken}`)
    .send({ email: 'reader@example.com', code });

  assert.equal(response.status, 200);
  assert.equal(response.body.data.user.id, guestId);
  assert.equal(models.users.length, 1);
  assert.equal(guest.coins, 100);
  assert.equal(guest.type, 'registered');
  assert.equal(guest.email, 'reader@example.com');
  assert.deepEqual(guest.favorites, ['favorite-a']);
  assert.deepEqual(guest.watchHistory, [{ dramaId: 'drama-a', positionSeconds: 42 }]);
});

/** Verifies failed checks consume at most five attempts and then reject further use. */
test('POST /api/v1/auth/otp/verify caps incorrect attempts at five', async () => {
  const { app, models, sentMessages } = createTestContext();
  await requestTestCode(app, sentMessages);
  const wrongCode = sentMessages[0].code === '000000' ? '000001' : '000000';

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await request(app)
      .post('/api/v1/auth/otp/verify')
      .send({ email: 'reader@example.com', code: wrongCode });
    assert.equal(response.status, 400);
    assert.equal(response.body.code, 'INVALID_OTP');
  }

  assert.equal(models.otpCodes[0].attempts, 5);
  const finalResponse = await request(app)
    .post('/api/v1/auth/otp/verify')
    .send({ email: 'reader@example.com', code: sentMessages[0].code });

  assert.equal(finalResponse.status, 400);
  assert.equal(models.users.length, 0);
});

/** Verifies an expired code cannot create or upgrade an account. */
test('POST /api/v1/auth/otp/verify rejects expired codes', async () => {
  const { app, models, sentMessages } = createTestContext();
  const code = await requestTestCode(app, sentMessages);
  models.otpCodes[0].expiresAt = new Date(Date.now() - 1);
  const response = await request(app)
    .post('/api/v1/auth/otp/verify')
    .send({ email: 'reader@example.com', code });

  assert.equal(response.status, 400);
  assert.equal(response.body.code, 'INVALID_OTP');
  assert.equal(models.users.length, 0);
});

/** Verifies the access-token middleware populates request.user for protected routes. */
test('auth middleware resolves the bearer token to request.user', async () => {
  const { models } = createTestContext();
  const user = await models.UserModel.create({ type: 'guest' });
  const accessToken = createAccessToken(user);
  let authenticatedUser = null;
  const middleware = createAuthMiddleware({ userModel: models.UserModel });
  const requestContext = {
    /** Returns the test authorization header. */
    get() {
      return `Bearer ${accessToken}`;
    },
  };

  /** Captures the middleware result and asserts successful authentication. */
  function captureAuthResult(error) {
    assert.equal(error, undefined);
    authenticatedUser = requestContext.user;
  }

  await middleware(requestContext, {}, captureAuthResult);

  assert.equal(authenticatedUser._id, user._id);
});

// Returning phone users keep their existing wallet, even from a fresh guest.
test('phone OTP grants the welcome bonus once', async () => {
  const { app, models, sentMessages } = createTestContext();
  const phone = '+919999999999';
  for (const expected of [100, 14]) {
    const guest = await request(app).post('/api/v1/auth/guest').send({});
    await request(app).post('/api/v1/auth/otp/request').send({ phone }).expect(202);
    const session = await request(app).post('/api/v1/auth/otp/verify')
      .set('Authorization', 'Bearer ' + guest.body.data.accessToken)
      .send({ phone, displayName: expected === 100 ? '  Sam  ' : 'Change', code: sentMessages.at(-1).code }).expect(200);
    assert.equal(session.body.data.user.id, models.users[0]._id);
    assert.equal(models.users[0].coins, expected);
    assert.equal(models.users[0].displayName, 'Sam');
    models.users[0].coins = 14;
  }
});
