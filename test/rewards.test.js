const assert = require('node:assert/strict');
const test = require('node:test');
const request = require('supertest');
const app = require('../src/app');
const User = require('../src/models/User');
const Episode = require('../src/models/Episode');
const Drama = require('../src/models/Drama');
const Admin = require('../src/models/AdminUser');
const rewards = require('../src/services/reward.service');
const { createAccessToken, createAdminToken } = require('../src/services/token.service');
require('../test-support/analyticsDatabase').useAnalyticsDatabase();

// Confirm that parallel previews and retries cannot exceed the guest allowance.
test('guest previews and social permissions', async () => {
  const user = await User.create({ type: 'guest' });
  const auth = 'Bearer ' + createAccessToken(user);
  const drama = await Drama.create({ title: 'Guest', status: 'published' });
  const episodes = await Episode.insertMany(Array.from({ length: 11 }, (_, index) => ({
    dramaId: drama.id, episodeNumber: index + 1, status: 'ready', hlsPath: 'a/master.m3u8',
  })));
  user.completedEpisodes = episodes.map(item => item._id);
  await user.save();
  const results = await Promise.allSettled(episodes.map(item => rewards.authorizePlayback(user, item)));
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 10);
  assert.equal(results.find(result => result.status === 'rejected').reason.code, 'GUEST_LIMIT');
  const saved = await User.findById(user.id);
  assert.equal(saved.previews.length, 10);
  const path = '/api/v1/episodes/' + saved.previews[0];
  await request(app).get(path + '/play').expect(401);
  await request(app).get(path + '/play').set('Authorization', auth).set('DNT', '1').expect(200);
  await request(app).put(path + '/like').set('Authorization', auth).expect(403);
  await request(app).post(path + '/comments').set('Authorization', auth).send({ text: 'Test' }).expect(403);
  await request(app).post('/api/v1/favorites/' + drama.id).set('Authorization', auth).expect(403);
  await request(app).get('/api/v1/rewards').set('Authorization', auth).expect(403);
  const preview = await request(app).get('/api/v1/rewards/vip').set('Authorization', auth).expect(200);
  assert.deepEqual(Object.keys(preview.body.data), ['products']);
  assert.deepEqual(preview.body.data.products.map(item => item.price), [600, 1200, 10100]);
});

// Exercise the real wallet and task endpoints with separate viewer and admin tokens.
test('debits, link rewards and ad credits are idempotent', async () => {
  const user = await User.create({ type: 'registered', coins: 100, email: 'rewards@example.com' });
  const auth = 'Bearer ' + createAccessToken(user);
  const admin = await Admin.create({ email: 'owner@example.com', passwordHash: 'example', role: 'super_admin' });
  const owner = 'Bearer ' + createAdminToken(admin);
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
  const task = await request(app).post(dashboard + '/tasks').set('Authorization', owner)
    .send({ title: 'Follow us', kind: 'manual', url: 'https://example.org/channel', coins: 17 }).expect(200);
  const launches = await Promise.all([1, 2].map(() => request(app).post(wallet + '/claim').set('Authorization', auth)
    .send({ taskId: task.body.data._id, opened: true })));
  assert.deepEqual(launches.map(item => item.status).sort(), [200, 409]);
  const ad = await rewards.create(admin, { title: 'Watch ad', kind: 'ad', coins: 8 });
  await request(app).get(wallet + '/verify?signature=fake').expect(403);
  const event = { userId: user.id, kind: 'task', id: ad.id, transaction: 'abc' };
  await Promise.all([rewards.rewardAd(event), rewards.rewardAd(event)]);
  assert.equal((await User.findById(user.id)).coins, 100 - price + 17 + 8);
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
