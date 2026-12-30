const test = require('node:test');
const assert = require('node:assert/strict');
const verify = require('../src/services/facebook.service');
const createLogin = require('../src/services/socialLogin.service');
const offers = require('../src/services/offerHistory.service');
const { signupCoins } = require('../src/config/rewards');
const { socialBody } = require('../src/validators/auth.validator');

// Use fake provider responses without exchanging any real credentials.
test('Facebook sign-in verifies the app and subject before upgrading a guest', async t => {
  process.env.FACEBOOK_APP_ID = '123';
  process.env.FACEBOOK_APP_SECRET = 'test';
  const data = { app_id: '456', user_id: '7', type: 'USER', is_valid: true };
  const profile = { id: '8', name: 'Viewer' };
  t.mock.method(global, 'fetch', async url => ({
    ok: true, json: async () => String(url).includes('debug_token') ? { data } : profile,
  }));
  await assert.rejects(verify('credential'), { code: 'INVALID_FACEBOOK' });
  data.app_id = '123';
  await assert.rejects(verify('credential'), { code: 'INVALID_FACEBOOK' });
  profile.id = '7';
  t.mock.method(offers, 'returningViewer', async () => false);
  const login = createLogin({
    UserModel: {
      init: async () => {},
      findOne: async filter => { assert.deepEqual(filter, { facebookId: '7' }); return null; },
      findOneAndUpdate: async (filter, update) => {
        assert.equal(filter.type, 'guest');
        assert.equal(update.$inc.coins, signupCoins);
        return update.$set;
      },
    },
    RefreshTokenModel: { deleteMany: async () => {} },
    clock: () => new Date(), issueTokenPair: user => user,
  });
  const credentials = { provider: 'facebook', token: 'credential' };
  const user = await login({ type: 'guest', _id: 'viewer' }, credentials);
  assert.equal(user.facebookId, '7');
  assert.equal(user.type, 'registered');
  await assert.rejects(login(user, credentials), { code: 'SESSION_CHANGED' });
});

// Reject extra fields that could be mistaken for trusted account data.
test('social login accepts only the provider and credential', () => {
  assert.ok(socialBody.validate({ provider: 'email', token: 'x' }).error);
  assert.ok(socialBody.validate({ provider: 'facebook', token: 'x', facebookId: '7' }).error);
  assert.equal(socialBody.validate({ provider: 'google', token: 'x' }).error, undefined);
});

// Removed endpoints must never issue a code or a viewer session.
test('legacy sign-in routes are unavailable', async () => {
  const client = require('supertest')(require('../src/app').createApp());
  for (const route of ['otp/request', 'otp/confirm', 'otp/verify', 'google',
    'password/request', 'password/login', 'password/reset', 'password/change']) {
    await client.post('/api/v1/auth/' + route).send({}).expect(404);
  }
});
