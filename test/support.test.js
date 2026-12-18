const { test } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const app = require('../src/app');
const User = require('../src/models/User');
const AdminUser = require('../src/models/AdminUser');
const SupportMessage = require('../src/models/SupportMessage');
const { createAccessToken, createAdminToken } = require('../src/services/token.service');
require('../test-support/analyticsDatabase').useAnalyticsDatabase();

// Verify both submission types, private reads and stable pagination.
test('profile support accepts guest and member messages for super admins only', async () => {
  const client = request(app);
  const path = '/api/v1/support';
  const inbox = '/api/v1/admin/support';
  const guest = 'Bearer ' + createAccessToken(await User.create({ type: 'guest' }));
  const member = 'Bearer ' + createAccessToken(await User.create({ type: 'registered' }));
  const owner = 'Bearer ' + createAdminToken(await AdminUser.create({
    email: 'owner@example.com', role: 'super_admin', passwordHash: 'unused',
  }));
  const editor = 'Bearer ' + createAdminToken(await AdminUser.create({
    email: 'editor@example.com', role: 'editor', passwordHash: 'unused',
  }));
  const contact = { kind: 'contact', message: 'Please help' };
  await client.post(path).send(contact).expect(401);
  await client.post(path).set('Authorization', guest).send(contact).expect(400);
  await client.post(path).set('Authorization', guest).send({ ...contact, replyEmail: 'bad' }).expect(400);
  await client.post(path).set('Authorization', guest).send({ ...contact, replyEmail: 'help@example.com' }).expect(201);
  await client.post(path).set('Authorization', member).send({ kind: 'feedback', message: '  ' }).expect(400);
  await client.post(path).set('Authorization', member).send({ kind: 'feedback', message: '  More drama  ' }).expect(201);
  await client.get(inbox).expect(401);
  await client.get(inbox).set('Authorization', editor).expect(403);
  const response = await client.get(inbox).set('Authorization', owner).expect(200);
  const [feedback, message] = response.body.data.items;
  assert.equal(feedback.message, 'More drama');
  assert.equal(feedback.replyEmail, undefined);
  assert.equal(message.replyEmail, 'help@example.com');
  await SupportMessage.insertMany(Array.from({ length: 20 }, () => ({ kind: 'feedback', message: 'Idea' })));
  const page = await client.get(inbox).set('Authorization', owner).expect(200);
  const older = await client.get(inbox + '?before=' + page.body.data.next).set('Authorization', owner).expect(200);
  assert.deepEqual(older.body.data, response.body.data);
});
