const { loginHeaders } = require('../test-support/adminSession');
const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createApp } = require('../src/app');
const AdminUser = require('../src/models/AdminUser');
const { hashAdminPassword } = require('../src/services/adminAuth.service');
const { verifyAdminToken } = require('../src/services/token.service');
require('../test-support/analyticsDatabase').useAnalyticsDatabase();

const client = request(createApp());

// Check the exact deadline without waiting two hours or changing database time.
test('admin sessions expire at two hours and sign-out revokes only this browser', async context => {
  const credentials = { email: 'session@example.com', password: 'testing-session-expiry' };
  const admin = await AdminUser.create({ email: credentials.email, role: 'super_admin',
    passwordHash: await hashAdminPassword(credentials.password) });
  const login = await client.post('/api/v1/admin/login').set('X-Mint-Admin', '1').send(credentials).expect(200);
  const other = await client.post('/api/v1/admin/login').set('X-Mint-Admin', '1').send(credentials).expect(200);
  const { expiresIn } = login.body.data;
  assert.equal(login.body.data.accessToken, undefined);
  assert.match(login.headers['set-cookie'][0], /HttpOnly; SameSite=Strict/);
  const headers = loginHeaders(login);
  // Simulate a reload with the cookie but no in-memory CSRF token.
  function restore(cookie) {
    return client.get('/api/v1/admin/session').set('Cookie', cookie).set('X-Mint-Admin', '1');
  }
  await client.get('/api/v1/admin/session').set('X-Mint-Admin', '1').expect(401);
  await client.get('/api/v1/admin/session').set('Cookie', headers.Cookie).expect(403);
  await restore(headers.Cookie).set('Origin', 'https://untrusted.invalid').expect(403);
  const restored = await restore(headers.Cookie).expect(200);
  assert.equal(restored.headers['set-cookie'], undefined);
  assert.deepEqual(restored.body.data, { admin: login.body.data.admin,
    csrfToken: login.body.data.csrfToken, expiresAt: login.body.data.expiresAt });
  await client.get('/api/v1/admin/categories').set(headers)
    .set('X-CSRF-Token', restored.body.data.csrfToken).expect(200);
  const accessToken = headers.Cookie.split('=')[1];
  await client.get('/api/v1/admin/categories').set('Cookie', headers.Cookie).expect(403);
  await client.get('/api/v1/admin/categories').set(headers).set('Origin', 'https://untrusted.invalid').expect(403);
  await client.get('/api/v1/admin/categories').set(headers).set('X-CSRF-Token', other.body.data.csrfToken).expect(401);
  await client.get('/api/v1/admin/categories').set('Authorization', 'Bearer ' + accessToken).expect(401);
  const claims = verifyAdminToken(accessToken, true);
  assert.equal(expiresIn, 7200);
  assert.equal(claims.exp - claims.iat, 7200);
  await client.get('/api/v1/me').set(headers).expect(401);
  await AdminUser.updateOne({ _id: admin._id }, { role: 'editor' });
  assert.equal((await restore(headers.Cookie)).body.data.admin.role, 'editor');
  await client.get('/api/v1/admin/support').set(headers).expect(403);
  await client.post('/api/v1/admin/logout').set(headers).expect('Set-Cookie', /Expires=Thu, 01 Jan 1970/).expect(200);
  await restore(headers.Cookie).expect(401);
  await client.post('/api/v1/admin/categories').set(headers).send({ name: 'Test' }).expect(401);
  const second = loginHeaders(other);
  const otherToken = second.Cookie.split('=')[1];
  await client.get('/api/v1/admin/categories').set(second).expect(200);
  const deadline = verifyAdminToken(otherToken, true).exp * 1000;
  const clock = context.mock.method(Date, 'now', () => deadline - 1);
  assert.equal(verifyAdminToken(otherToken), String(admin._id));
  clock.mock.mockImplementation(() => deadline);
  await client.get('/api/v1/admin/categories').set(second).expect(401);
  await restore(second.Cookie).expect(401);
  clock.mock.restore();
});

// Rotation must preserve the device identity so logout invalidates both access tokens.
test('viewer sign-out blocks earlier tokens and cannot grant admin privileges', async () => {
  const guest = await client.post('/api/v1/auth/guest').send({});
  const initial = guest.body.data;
  const rotated = await client.post('/api/v1/auth/refresh').send({ refreshToken: initial.refreshToken }).expect(200);
  const current = rotated.body.data;
  await client.get('/api/v1/me').set('Authorization', 'Bearer ' + current.accessToken).expect(200);
  await client.get('/api/v1/admin/categories').set('Authorization', 'Bearer ' + current.accessToken).expect(401);
  await client.post('/api/v1/auth/logout').send({ refreshToken: current.refreshToken }).expect(200);
  for (const pair of [initial, current]) {
    await client.get('/api/v1/me').set('Authorization', 'Bearer ' + pair.accessToken).expect(401);
  }
  await client.post('/api/v1/auth/refresh').send({ refreshToken: current.refreshToken }).expect(401);
});
