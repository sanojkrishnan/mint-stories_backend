const assert = require('node:assert/strict');
const { test } = require('node:test');
const request = require('supertest');
const { createApp } = require('../src/app');
const User = require('../src/models/User');
const Admin = require('../src/models/AdminUser');
const { Task } = require('../src/models/RewardTask');
const { createAdminToken, createAccessToken } = require('../src/services/token.service');
const rewards = require('../src/services/reward.service');
const { installRewards, streak } = require('../src/services/builtinRewards.service');
require('../test-support/analyticsDatabase').useAnalyticsDatabase();

// Verify production installation, restricted edits and idempotent rewards.
test('permanent offers preserve amounts and enforce payment rules', async () => {
  await installRewards();
  const client = request(createApp());
  const viewer = await User.create({ type: 'registered', email: 'viewer@example.com' });
  const admin = await Admin.create({ role: 'super_admin', email: 'admin@example.com', passwordHash: 'unused' });
  const owner = 'Bearer ' + createAdminToken(admin);
  const auth = 'Bearer ' + createAccessToken(viewer);
  const wallet = '/api/v1/rewards';
  const dashboard = '/api/v1/admin/rewards';
  const initial = (await client.get(wallet).set('Authorization', auth).expect(200)).body.data;
  assert.deepEqual(initial.checkin.coins, [10,10,20,20,25,30,50]);
  assert.deepEqual(initial.tasks.map(item => item.builtin).sort(),
    ['bonus','facebook','instagram','invite','share','telegram','video','youtube']);
  const first = await Task.findOne({ builtin: 'day1' });
  const endpoint = dashboard + '/tasks/' + first.id;
  await client.patch(endpoint).set('Authorization', owner).send({ active: false }).expect(400);
  await client.patch(endpoint).set('Authorization', owner).send({ title: 'changed' }).expect(400);
  await client.patch(endpoint).set('Authorization', owner).send({ coins: 12 }).expect(200);
  await installRewards();
  assert.equal(await Task.countDocuments(), 15);
  await client.post(wallet + '/checkin').set('Authorization', auth).expect(403);
  await User.updateOne({ _id: viewer.id }, { vipUntil: new Date(Date.now() + 60000) });
  const checks = await Promise.all([1,2].map(() => client.post(wallet + '/checkin').set('Authorization', auth)));
  assert.deepEqual(checks.map(check => check.status).sort(), [200,409]);
  assert.equal((await User.findById(viewer.id)).coins, 12);
  await User.updateOne({ _id: viewer.id }, { $unset: { vipUntil: 1 } });
  const video = await Task.findOne({ builtin: 'video' });
  const event = { userId: viewer.id, kind: 'task', id: video.id };
  await Promise.all(Array.from({ length: 32 }, (_, index) =>
    rewards.rewardAd({ ...event, transaction: String(index) })));
  await rewards.rewardAd({ ...event, transaction: '1' });
  assert.equal((await User.findById(viewer.id)).coins, 612);
  const invite = await Task.findOne({ builtin: 'invite' });
  const body = { taskId: invite.id, proof: 'invitation proof' };
  const claim = await client.post(wallet + '/claim').set('Authorization', auth).send(body).expect(200);
  for (let index = 0; index < 2; index++) {
    await client.post(dashboard + '/review').set('Authorization', owner)
      .send({ claimId: claim.body.data._id, approve: true }).expect(200);
  }
  await client.post(wallet + '/claim').set('Authorization', auth).send(body).expect(409);
  assert.equal((await User.findById(viewer.id)).coins, 1112);
});

// Verify rollover and missed days without changing the system clock.
test('daily streak advances, resets and wraps', () => {
  const previous = { checkinDate: '2026-01-01', checkinDay: 5 };
  const next = Date.parse('2026-01-02T00:00:00Z');
  assert.equal(streak(previous, next).day, 6);
  assert.equal(streak(previous, next + 86400000).day, 1);
  assert.equal(streak({ ...previous, checkinDay: 7 }, next).day, 1);
});
