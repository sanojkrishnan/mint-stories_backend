const { adminHeaders } = require('../test-support/adminSession');
const assert = require('node:assert/strict');
const test = require('node:test');
const request = require('supertest');
const app = require('../src/app');
const User = require('../src/models/User');
const Episode = require('../src/models/Episode');
const Drama = require('../src/models/Drama');
const Admin = require('../src/models/AdminUser');
const rewards = require('../src/services/reward.service');
const { createAccessToken } = require('../src/services/token.service');
require('../test-support/analyticsDatabase').useAnalyticsDatabase();

// Guests earn and spend coins per series without acquiring store privileges.
test('guest episode access, wallet and social permissions', async () => {
  const user = await User.create({ type: 'guest' });
  const auth = 'Bearer ' + createAccessToken(user);
  const drama = await Drama.create({ title: 'Guest', status: 'published' });
  const episodes = await Episode.insertMany(Array.from({ length: 30 }, (_, index) => ({
    dramaId: drama.id, episodeNumber: index + 1, status: 'ready', hlsPath: 'a/master.m3u8',
  })));
  const path = '/api/v1/episodes/' + episodes[9].id;
  await request(app).get(path + '/play').expect(401);
  await request(app).get(path + '/play').set('Authorization', auth).set('DNT', '1').expect(200);
  const other = await Drama.create({ title: 'Another series', status: 'published' });
  const opener = await Episode.create({ dramaId: other.id, episodeNumber: 1, status: 'ready', hlsPath: 'a/master.m3u8' });
  await User.updateOne({ _id: user.id }, { previews: episodes.map(item => item._id) });
  await request(app).get('/api/v1/episodes/' + opener.id + '/play').set('Authorization', auth).expect(200);
  await request(app).put(path + '/like').set('Authorization', auth).expect(200);
  await request(app).post('/api/v1/favorites/' + drama.id).set('Authorization', auth).expect(200);
  const wallet = '/api/v1/rewards';
  const initial = (await request(app).get(wallet).set('Authorization', auth).expect(200)).body.data;
  assert.equal(initial.coins, 0);
  assert.equal(initial.canPurchase, false);
  const paid = { episodeId: episodes[10].id };
  const access = await request(app).get(wallet + '/series/' + drama.id + '/access').set('Authorization', auth).expect(200);
  assert.deepEqual(access.body.requiresUnlock, [11]);
  await request(app).post(wallet + '/unlock').set('Authorization', auth).send(paid).expect(409);
  const task = await rewards.create({}, { title: 'Guest link', kind: 'manual', coins: 25, url: 'https://example.org/guest' });
  await request(app).post(wallet + '/claim').set('Authorization', auth).send({ taskId: task.id, opened: true }).expect(200);
  const receipt = (await User.findById(user.id)).pendingRewards[0];
  assert.equal((await User.findById(user.id)).coins, 0);
  const responses = await Promise.all([1, 2].map(() => request(app).post(wallet + '/collect')
    .set('Authorization', auth).send({ rewardId: receipt.id })));
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 409]);
  await request(app).post(wallet + '/unlock').set('Authorization', auth).send(paid).expect(200);
  await request(app).get('/api/v1/episodes/' + paid.episodeId + '/play').set('Authorization', auth).expect(200);
  assert.equal((await User.findById(user.id)).coins, 5);
  const extra = episodes[11];
  for (let index = 0; index < initial.ads; index++) {
    await rewards.rewardAd({ kind: 'episode', id: extra.id, userId: user.id, transaction: 'guest-' + index });
  }
  await request(app).get('/api/v1/episodes/' + extra.id + '/play').set('Authorization', auth).expect(200);
  assert.equal((await User.findById(user.id)).coins, 5);
  const preview = await request(app).get('/api/v1/rewards/vip').set('Authorization', auth).expect(200);
  assert.deepEqual(Object.keys(preview.body.data), ['products']);
  assert.deepEqual(preview.body.data.products.map(item => item.price), [600, 1200, 10100]);
});

// Exercise the real wallet and task endpoints with separate viewer and admin tokens.
test('debits, link rewards and ad credits are idempotent', async () => {
  const user = await User.create({ type: 'registered', coins: 100, email: 'rewards@example.com' });
  const auth = 'Bearer ' + createAccessToken(user);
  const admin = await Admin.create({ email: 'owner@example.com', passwordHash: 'example', role: 'super_admin' });
  const owner = adminHeaders(admin);
  const drama = await Drama.create({ title: 'Member', status: 'published' });
  const previous = await Episode.create({ dramaId: drama.id, episodeNumber: 10, status: 'ready', hlsPath: 'a/master.m3u8' });
  user.completedEpisodes.push(previous._id);
  await user.save();
  const episode = await Episode.create({ dramaId: drama.id, episodeNumber: 11, status: 'ready', hlsPath: 'a/master.m3u8' });
  const path = '/api/v1/episodes/' + episode.id + '/play';
  await request(app).get(path).set('Authorization', auth).expect(403);
  const wallet = '/api/v1/rewards';
  const dashboard = '/api/v1/admin/rewards';
  const price = (await rewards.list(user)).price;
  assert.equal(price, 20);
  const charges = await Promise.all([1, 2].map(() => request(app).post(wallet + '/unlock').set('Authorization', auth)
    .send({ episodeId: episode.id }).expect(200)));
  assert.deepEqual(charges.map(response => response.body.data.coinsSpent).sort(), [0, 20]);
  await request(app).get(path).set('Authorization', auth).set('DNT', '1').expect(200);
  const task = await request(app).post(dashboard + '/tasks').set(owner)
    .send({ title: 'Follow us', kind: 'manual', url: 'https://example.org/channel', coins: 17 }).expect(200);
  const launches = await Promise.all([1, 2].map(() => request(app).post(wallet + '/claim').set('Authorization', auth)
    .send({ taskId: task.body.data._id, opened: true })));
  assert.deepEqual(launches.map(item => item.status).sort(), [200, 409]);
  const ad = await rewards.create(admin, { title: 'Watch ad', kind: 'ad', coins: 7 });
  await request(app).get(wallet + '/verify?signature=fake').expect(403);
  const event = { userId: user.id, kind: 'task', id: ad.id, transaction: 'abc' };
  await Promise.all([rewards.rewardAd(event), rewards.rewardAd(event)]);
  for (const reward of (await User.findById(user.id)).pendingRewards) {
    await request(app).post(wallet + '/collect').set('Authorization', auth).send({ rewardId: reward.id }).expect(200);
  }
  assert.equal((await User.findById(user.id)).coins, 100 - price + 17 + 7);
});

// A retried callback must never count as a second ad.
test('rewarded playback counts distinct ad receipts and costs no coins', async () => {
  const viewer = await User.create({ type: 'registered', email: 'ads@example.com', coins: 3 });
  const drama = await Drama.create({ title: 'Ads', status: 'published' });
  const previous = await Episode.create({ dramaId: drama.id, episodeNumber: 10, status: 'ready', hlsPath: 'a/master.m3u8' });
  viewer.completedEpisodes.push(previous._id);
  await viewer.save();
  const episode = await Episode.create({ dramaId: drama.id, episodeNumber: 11, status: 'ready', hlsPath: 'a/master.m3u8' });
  const ad = { kind: 'episode', id: episode.id, transaction: 'first', userId: viewer.id };
  await rewards.rewardAd(ad);
  await rewards.rewardAd(ad);
  const progress = await rewards.list(await User.findById(viewer.id));
  assert.equal(progress.watched.length, 1);
  if (progress.ads === 2) {
    assert.equal(progress.unlocks.length, 0);
    await rewards.rewardAd({ ...ad, transaction: 'second' });
  }
  const refreshed = await User.findById(viewer.id);
  assert.equal(refreshed.coins, 3);
  await rewards.authorizePlayback(refreshed, episode);
});

// Concurrent ad callbacks share one daily budget per placement.
test('episode and task ads have independent limits and reset at UTC midnight', async () => {
  const { record, usage } = require('../src/services/dailyAds.service');
  const viewer = await User.create({ type: 'guest' });
  const task = { _id: viewer.id, title: 'Bonus', coins: 30 };
  const day = '2026-12-01';
  for (const kind of ['episode', 'task']) {
    await Promise.all(Array.from({ length: 12 }, (_, index) =>
      record(viewer, kind, kind + index, day, kind === 'episode' ? viewer.id : task)));
  }
  const saved = await User.findById(viewer.id);
  assert.equal(saved.pendingRewards.length, 10);
  assert.ok(saved.pendingRewards.every(item => item.coins === 7));
  assert.equal(saved.adReceipts.length, 10);
  assert.equal(usage(saved, 'task', '2026-12-02').count, 0);
  const next = await record(saved, 'episode', 'new', '2026-12-02', viewer.id);
  assert.equal(usage(next, 'episode', '2026-12-02').count, 1);
});
