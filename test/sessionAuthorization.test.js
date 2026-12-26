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
  const login = await client.post('/api/v1/admin/login').send(credentials).expect(200);
  const other = await client.post('/api/v1/admin/login').send(credentials).expect(200);
  const { accessToken, expiresIn } = login.body.data;
  const claims = verifyAdminToken(accessToken, true);
  assert.equal(expiresIn, 7200);
  assert.equal(claims.exp - claims.iat, 7200);
  const bearer = 'Bearer ' + accessToken;
  await client.get('/api/v1/me').set('Authorization', bearer).expect(401);
  await AdminUser.updateOne({ _id: admin._id }, { role: 'editor' });
  await client.get('/api/v1/admin/support').set('Authorization', bearer).expect(403);
  await client.post('/api/v1/admin/logout').set('Authorization', bearer).expect(200);
  await client.post('/api/v1/admin/categories').set('Authorization', bearer).send({ name: 'Test' }).expect(401);
  const second = 'Bearer ' + other.body.data.accessToken;
  await client.get('/api/v1/admin/categories').set('Authorization', second).expect(200);
  const deadline = verifyAdminToken(other.body.data.accessToken, true).exp * 1000;
  const clock = context.mock.method(Date, 'now', () => deadline - 1);
  assert.equal(verifyAdminToken(other.body.data.accessToken), String(admin._id));
  clock.mock.mockImplementation(() => deadline);
  await client.get('/api/v1/admin/categories').set('Authorization', second).expect(401);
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
