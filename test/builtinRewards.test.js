const { adminHeaders } = require('../test-support/adminSession');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const request = require('supertest');
const { createApp } = require('../src/app');
const User = require('../src/models/User');
const Admin = require('../src/models/AdminUser');
const { Task } = require('../src/models/RewardTask');
const { createAccessToken } = require('../src/services/token.service');
const rewards = require('../src/services/reward.service');
const { installRewards, streak } = require('../src/services/builtinRewards.service');
require('../test-support/analyticsDatabase').useAnalyticsDatabase();

// Verify production installation, restricted edits and idempotent rewards.
test('permanent offers preserve amounts and enforce payment rules', async () => {
  for (const network of ['YOUTUBE', 'TELEGRAM', 'FACEBOOK', 'INSTAGRAM']) {
    process.env['REWARD_' + network + '_URL'] = 'https://example.org/' + network;
  }
  await installRewards();
  const client = request(createApp());
  const viewer = await User.create({ type: 'registered', email: 'viewer@example.com' });
  const admin = await Admin.create({ role: 'super_admin', email: 'admin@example.com', passwordHash: 'unused' });
  const owner = adminHeaders(admin);
  const auth = 'Bearer ' + createAccessToken(viewer);
  const wallet = '/api/v1/rewards';
  const dashboard = '/api/v1/admin/rewards';
  const initial = (await client.get(wallet).set('Authorization', auth).expect(200)).body.data;
  assert.deepEqual(initial.checkin.coins, [10,10,20,20,25,30,50]);
  assert.deepEqual(initial.tasks.map(item => item.builtin).sort(),
    ['bonus','facebook','instagram','share','telegram','youtube']);
  const first = await Task.findOne({ builtin: 'day1' });
  const endpoint = dashboard + '/tasks/' + first.id;
  await client.patch(endpoint).set(owner).send({ active: false }).expect(400);
  await client.patch(endpoint).set(owner).send({ title: 'changed' }).expect(400);
  await client.patch(endpoint).set(owner).send({ coins: 12 }).expect(200);
  await installRewards();
  assert.equal(await Task.countDocuments(), 13);
  const checks = await Promise.all([1,2].map(() => client.post(wallet + '/checkin').set('Authorization', auth)));
  assert.deepEqual(checks.map(check => check.status).sort(), [200,409]);
  for (const reward of (await User.findById(viewer.id)).pendingRewards) {
    await client.post(wallet + '/collect').set('Authorization', auth).send({ rewardId: reward.id }).expect(200);
  }
  assert.equal((await User.findById(viewer.id)).coins, 12);
  await User.updateOne({ _id: viewer.id }, { $unset: { vipUntil: 1 } });
  const retired = await Task.create({ builtin: 'video', title: 'Watch rewarded videos', coins: 7, kind: 'ad' });
  const offers = await rewards.list(await User.findById(viewer.id));
  assert.ok(!offers.tasks.some(task => task.builtin === 'video'));
  await rewards.rewardAd({ userId: viewer.id, kind: 'task', id: retired.id, transaction: 'retired' });
  assert.equal((await User.findById(viewer.id)).pendingRewards.length, 0);
  const bonus = await Task.findOne({ builtin: 'bonus' });
  const event = { userId: viewer.id, kind: 'task', id: bonus.id };
  await Promise.all(Array.from({ length: 32 }, (_, index) =>
    rewards.rewardAd({ ...event, transaction: String(index) })));
  await rewards.rewardAd({ ...event, transaction: '1' });
  for (const reward of (await User.findById(viewer.id)).pendingRewards) {
    await client.post(wallet + '/collect').set('Authorization', auth).send({ rewardId: reward.id }).expect(200);
  }
  assert.equal((await User.findById(viewer.id)).coins, 82);
  const afterAd = await rewards.list(await User.findById(viewer.id));
  assert.ok(afterAd.adCooldownUntil > afterAd.serverTime && afterAd.adCooldownUntil <= afterAd.serverTime + 30000);
  const invite = await Task.create({ builtin: 'invite', title: 'Invite friends', coins: 500, kind: 'manual' });
  await installRewards();
  assert.equal((await Task.findById(invite.id)).active, false);
  assert.ok(!(await rewards.dashboard()).tasks.some(task => task.builtin === 'invite'));
  await client.post(wallet + '/claim').set('Authorization', auth).send({ taskId: invite.id, opened: true }).expect(409);
  const share = await Task.findOne({ builtin: 'share' });
  const body = { taskId: share.id, opened: true };
  await client.post(wallet + '/claim').set('Authorization', auth).send(body).expect(200);
  await client.post(wallet + '/claim').set('Authorization', auth).send(body).expect(409);
  for (const reward of (await User.findById(viewer.id)).pendingRewards) {
    await client.post(wallet + '/collect').set('Authorization', auth).send({ rewardId: reward.id }).expect(200);
  }
  assert.equal((await User.findById(viewer.id)).coins, 112);
});

// Verify rollover and missed days without changing the system clock.
test('daily streak advances, resets and wraps', () => {
  const previous = { checkinDate: '2026-01-01', checkinDay: 5 };
  const next = Date.parse('2026-01-02T00:00:00Z');
  assert.equal(streak(previous, next).day, 6);
  assert.equal(streak(previous, next + 86400000).day, 1);
  assert.equal(streak({ ...previous, checkinDay: 7 }, next).day, 1);
});
