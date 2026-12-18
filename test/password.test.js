const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createApp } = require('../src/app');
const { createAuthService } = require('../src/services/auth.service');
const User = require('../src/models/User');
const { createAccessToken } = require('../src/services/token.service');
require('../test-support/analyticsDatabase').useAnalyticsDatabase();

// Exercise real hashed credentials and capture only test verification codes.
function setup() {
  const messages = new Map();
  const authService = createAuthService({ email: {
    // Simulate the configured email and SMS delivery service.
    async sendOtp(to, code) { messages.set(to, code); },
  } });
  const client = request(createApp({ authService }));
  // Use the same endpoints as Profile.
  function post(action, body, accessToken) {
    const call = client.post('/api/v1/auth/' + action);
    if (accessToken) call.set('Authorization', 'Bearer ' + accessToken);
    return call.send(body);
  }
  return { client, post, messages };
}

const password = 'summer garden across the river';
const replacement = 'another quiet morning by the lake';

// Reject OTP-only signup and protect the original password against repeat signup.
test('registration requires a password and rejects repeat signup', async () => {
  const { client, post, messages } = setup();
  const email = 'unique@example.com';
  await post('otp/request', { email }).expect(202);
  await post('otp/verify', { email, code: messages.get(email) }).expect(400);
  await post('otp/verify', { email, code: messages.get(email), password: 'short' }).expect(400);
  await post('otp/verify', { email, password, code: messages.get(email) }).expect(200);
  await post('password/login', { email, password }).expect(200);
  await post('otp/request', { email }).expect(202);
  const duplicate = { email: '  UNIQUE@example.com ', password: replacement, code: messages.get(email) };
  const conflict = await post('otp/verify', duplicate).expect(409);
  assert.equal(conflict.body.code, 'CONTACT_ALREADY_REGISTERED');
  await post('otp/verify', duplicate).expect(400);
  assert.equal(await User.countDocuments({ email }), 1);
  await post('password/login', { email, password }).expect(200);
});

// Verify one-time setup, credential changes, and revocation of other sessions.
test('password login and change preserve the verified account and invalidate older sessions', async () => {
  const { client, post, messages } = setup();
  const email = 'viewer@example.com';
  await post('otp/request', { email }).expect(202);
  const initial = (await post('otp/verify', { email, password, code: messages.get(email) }).expect(200)).body.data;
  await post('password/request', { email }).expect(202);
  const setupBody = { email, code: messages.get(email), newPassword: password };
  await post('otp/verify', { email, password, code: setupBody.code }).expect(400);
  await post('password/reset', { ...setupBody, newPassword: 'short' }).expect(400);
  await post('password/reset', { ...setupBody, newPassword: ' '.repeat(16) }).expect(400);
  const created = (await post('password/reset', setupBody).expect(200)).body.data;
  await post('password/reset', setupBody).expect(400);
  await post('refresh', { refreshToken: initial.refreshToken }).expect(401);
  await client.get('/api/v1/me').set('Authorization', 'Bearer ' + initial.accessToken).expect(401);
  const profile = await client.get('/api/v1/me').set('Authorization', 'Bearer ' + created.accessToken).expect(200);
  assert.equal(profile.body.data.hasPassword, true);
  assert.equal(profile.body.data.coins, 100);
  assert.equal(profile.body.data.passwordHash, undefined);
  assert.equal((await User.findById(initial.user.id)).passwordHash, undefined);
  const login = (await post('password/login', { email: email.toUpperCase(), password }).expect(200)).body.data;
  assert.equal(login.user.id, initial.user.id);
  const change = { currentPassword: password, newPassword: replacement };
  await post('password/change', { ...change, currentPassword: 'incorrect' }, login.accessToken).expect(400);
  const updated = (await post('password/change', change, login.accessToken).expect(200)).body.data;
  await post('refresh', { refreshToken: created.refreshToken }).expect(401);
  await client.get('/api/v1/me').set('Authorization', 'Bearer ' + login.accessToken).expect(401);
  await post('password/login', { email, password }).expect(401);
  await post('password/login', { email, password: replacement }).expect(200);
  await post('refresh', { refreshToken: updated.refreshToken }).expect(200);
});

// Require a registered contact and limit each code to the correct recovery flow.
test('phone recovery cannot create accounts or use a normal sign-in code', async () => {
  const { post, messages } = setup();
  // Complete phone ownership verification for the requested purpose.
  async function verify(action) {
    await post(action, { phone }).expect(202);
    return messages.get(phone);
  }
  const phone = '+919999999991';
  const guest = await User.create({ type: 'guest' });
  await post('password/change', { currentPassword: password, newPassword: replacement }, createAccessToken(guest)).expect(403);
  await post('password/reset', { phone, code: await verify('password/request'), newPassword: password }).expect(400);
  assert.equal(await User.countDocuments({ phone }), 0);
  const viewer = await User.create({ type: 'registered', phone, coins: 34 });
  await post('password/reset', { phone, code: await verify('otp/request'), newPassword: password }).expect(400);
  for (const newPassword of [password, replacement]) {
    await post('password/reset', { phone, code: await verify('password/request'), newPassword }).expect(200);
  }
  await post('password/login', { phone, password }).expect(401);
  const login = await post('password/login', { phone, password: replacement }).expect(200);
  assert.equal(login.body.data.user.id, viewer.id);
  assert.equal((await User.findById(viewer.id)).coins, 34);
});

// An OTP unlocks only its own password step and cannot be replayed.
test('confirm code before signup and recovery with no early session', async () => {
  const { post, messages } = setup();
  const phone = '+919999999987';
  await post('otp/request', { phone }).expect(202);
  const code = messages.get(phone);
  const body = { phone, code, purpose: 'signup' };
  await post('otp/confirm', { ...body, code: code === '111111' ? '222222' : '111111' }).expect(400);
  const confirmed = (await post('otp/confirm', body).expect(200)).body.data;
  assert.deepEqual(Object.keys(confirmed), ['verificationToken']);
  assert.equal(await User.countDocuments({ phone }), 0);
  await post('otp/confirm', body).expect(400);
  const signup = { phone, password, code: confirmed.verificationToken };
  await post('password/reset', { phone, newPassword: password, code: signup.code }).expect(400);
  await post('otp/verify', signup).expect(200);
  await post('otp/verify', signup).expect(400);
  await post('password/request', { phone }).expect(202);
  const reset = await post('otp/confirm', { phone, purpose: 'reset', code: messages.get(phone) }).expect(200);
  await post('password/reset', { phone, code: reset.body.data.verificationToken, newPassword: replacement }).expect(200);
  await post('password/login', { phone, password: replacement }).expect(200);
});

// Separate unique indexes arbitrate simultaneous writes even outside the API.
test('only one concurrent registration can own a normalized contact', async () => {
  await User.init();
  for (const [first, second] of [
    [{ email: 'Owner@example.com' }, { email: ' owner@example.com ' }],
    [{ phone: '+919999999982' }, { phone: ' +919999999982 ' }],
  ]) {
    const results = await Promise.allSettled([first, second].map(contact =>
      User.create({ type: 'registered', ...contact })));
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(results.find(result => result.status === 'rejected').reason.code, 11000);
  }
});

// Confirm phone registration consumes one SMS code and never duplicates the account.
test('SMS signup requires the correct one-time code and a unique phone', async () => {
  const { post, messages } = setup();
  const phone = '+919999999983';
  await post('otp/request', { phone }).expect(202);
  const code = messages.get(phone);
  assert.match(code, /^\d{6}$/);
  await post('otp/verify', { phone, password, code: 'a'.repeat(64) }).expect(400);
  await post('otp/verify', { phone, password, code }).expect(200);
  await post('otp/verify', { phone, password, code }).expect(400);
  await post('otp/request', { phone }).expect(202);
  await post('otp/verify', { phone, password, code: messages.get(phone) }).expect(409);
  assert.equal(await User.countDocuments({ phone }), 1);
});
