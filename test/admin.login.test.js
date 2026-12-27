const { loginHeaders } = require('../test-support/adminSession');
const assert = require('node:assert/strict');
const test = require('node:test');
const request = require('supertest');
const { createApp } = require('../src/app');
const { hashAdminPassword } = require('../src/services/adminAuth.service');
const { createAccessToken } = require('../src/services/token.service');
const { createFakeAdminModels } = require('../test-support/fakeAdminModels');
const { createFakeUserModels } = require('../test-support/fakeUserModels');

/** Builds an app with one provisioned fake admin and regular user. */
async function createTestContext(role = 'editor') {
  const admins = [{
    _id: '000000000000000000000101',
    email: 'editor@example.com',
    passwordHash: await hashAdminPassword('a-strong-admin-password'),
    role,
  }];
  const adminModels = createFakeAdminModels({ admins });
  const users = [{ _id: '000000000000000000000001', type: 'registered' }];
  const userModels = createFakeUserModels(users);
  const app = createApp({
    adminUserModel: adminModels.AdminUserModel,
    userModel: userModels.UserModel,
    DramaModel: adminModels.DramaModel,
    EpisodeModel: adminModels.EpisodeModel,
    CategoryModel: adminModels.CategoryModel,
  });
  return { app, adminModels, userToken: createAccessToken(users[0]) };
}

/** Verifies admin login issues a separate token and only valid admin tokens authorize CRUD. */
test('POST /api/v1/admin/login issues a separate role-bearing admin token', async () => {
  const { app, adminModels, userToken } = await createTestContext();
  const login = await request(app)
    .post('/api/v1/admin/login').set('X-Mint-Admin', '1')
    .send({ email: 'editor@example.com', password: 'a-strong-admin-password' });
  const valid = await request(app)
    .get('/api/v1/admin/categories')
    .set(loginHeaders(login));
  const userTokenResponse = await request(app)
    .get('/api/v1/admin/categories')
    .set('Authorization', `Bearer ${userToken}`);
  const invalid = await request(app)
    .post('/api/v1/admin/login').set('X-Mint-Admin', '1')
    .send({ email: 'editor@example.com', password: 'wrong-password' });

  assert.equal(login.status, 200);
  assert.equal(login.body.data.admin.role, 'editor');
  assert.equal(valid.status, 200);
  assert.equal(userTokenResponse.status, 401);
  assert.equal(invalid.status, 401);
  assert.equal(adminModels.admins.length, 1);
});

/** Verifies role-check middleware rejects accounts outside the two documented roles. */
test('admin role middleware rejects roles outside super_admin and editor', async () => {
  const { app } = await createTestContext('viewer');
  const login = await request(app)
    .post('/api/v1/admin/login').set('X-Mint-Admin', '1')
    .send({ email: 'editor@example.com', password: 'a-strong-admin-password' });
  const denied = await request(app)
    .get('/api/v1/admin/categories')
    .set(loginHeaders(login));

  assert.equal(login.status, 200);
  assert.equal(denied.status, 403);
});
