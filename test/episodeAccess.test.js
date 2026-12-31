const assert = require('node:assert/strict');
const { test } = require('node:test');
const request = require('supertest');
const app = require('../src/app');
const User = require('../src/models/User');
const Episode = require('../src/models/Episode');
const Drama = require('../src/models/Drama');
const ViewEvent = require('../src/models/ViewEvent');
const rewards = require('../src/services/reward.service');
const { startPlayback, recordView } = require('../src/services/view.service');
const { installRewards, today } = require('../src/services/builtinRewards.service');
const { createAccessToken } = require('../src/services/token.service');
require('../test-support/analyticsDatabase').useAnalyticsDatabase();

// Keep analytics tied to the publication check without caching the next playback grant.
test('playback reads one published drama and checks again after it is hidden', async context => {
  const user = await User.create({ type: 'guest' });
  const categoryId = new (require('mongoose').Types.ObjectId)();
  const drama = await Drama.create({ title: 'Snapshot', status: 'published', categoryIds: [categoryId] });
  const episode = await Episode.create({ dramaId: drama.id, episodeNumber: 1, status: 'ready',
    hlsPath: 'a/master.m3u8', durationSeconds: 90 });
  const read = context.mock.method(Drama, 'findOne');
  // Send each grant request through normal viewer authentication.
  const play = () => request(app).get('/api/v1/episodes/' + episode.id + '/play')
    .set('Authorization', 'Bearer ' + createAccessToken(user));
  const response = await play().expect(200);
  assert.equal(read.mock.callCount(), 1);
  const event = await ViewEvent.findOne({ playbackId: response.body.data.playbackId });
  assert.deepEqual(event.categoryIds.map(String), [String(categoryId)]);
  await Drama.updateOne({ _id: drama.id }, { status: 'hidden' });
  await play().expect(404);
});

// Exercise sequential coverage and ensure a direct debit cannot bypass it.
test('ten included episodes per series, then paid access and expiring VIP', async () => {
  const user = await User.create({ type: 'registered', coins: 0 });
  const drama = await Drama.create({ title: 'Sequence', status: 'published' });
  const episodes = await Episode.insertMany(Array.from({ length: 30 }, (_, index) => ({
    dramaId: drama.id, episodeNumber: index + 1, status: 'ready', hlsPath: 'a/master.m3u8', durationSeconds: 100,
  })));
  const access = '/api/v1/rewards/series/' + drama.id + '/access';
  const auth = 'Bearer ' + createAccessToken(user);
  await request(app).get(access).expect(401);
  const initial = await request(app).get(access).set('Authorization', auth).expect(200);
  const free = Array.from({ length: 10 }, (_, index) => index + 1);
  assert.deepEqual(initial.body.data, free);
  assert.deepEqual(initial.body.requiresUnlock, []);
  await rewards.authorizePlayback(user, episodes[9]);
  const blocked = { code: 'PREVIOUS_EPISODE_REQUIRED' };
  await assert.rejects(rewards.unlock(user, { episodeId: episodes[10].id }), blocked);
  for (const episode of episodes.slice(9, 10)) {
    const current = await User.findById(user.id);
    await rewards.authorizePlayback(current, episode);
    await rewards.unlock(current, { episodeId: episode.id });
    const playbackId = await startPlayback(episode, current);
    const startedAt = new Date(Date.now() - 100000);
    const { createHmac } = require('node:crypto');
    const { environment } = require('../src/config/env');
    const viewerKey = createHmac('sha256', environment.playbackSigningSecret)
      .update('viewer/' + startedAt.toISOString().slice(0, 10) + '/' + user.id).digest('hex');
    await ViewEvent.updateOne({ playbackId }, { startedAt, viewerKey });
    await recordView(current, { playbackId, activeSeconds: 89, uniqueSeconds: 89 });
    await assert.rejects(rewards.authorizePlayback(await User.findById(user.id), episodes[episode.episodeNumber]), blocked);
    await recordView(current, { playbackId, activeSeconds: 90, uniqueSeconds: 90 });
  }
  const member = await User.findById(user.id);
  const choices = await request(app).get(access).set('Authorization', auth).expect(200);
  assert.deepEqual(choices.body.data, [...free, 11]);
  assert.deepEqual(choices.body.requiresUnlock, [11]);
  const guest = await User.create({ type: 'guest' });
  const previews = await request(app).get(access).set('Authorization', 'Bearer ' + createAccessToken(guest)).expect(200);
  assert.deepEqual(previews.body.data, free);
  assert.equal((await User.findById(guest.id)).previews.length, 0);
  assert.equal(member.unlocks.length, 0);
  await assert.rejects(rewards.authorizePlayback(member, episodes[10]), { code: 'UNLOCK_REQUIRED' });
  await assert.rejects(rewards.unlock(member, { episodeId: episodes[10].id }), { code: 'LOW_BALANCE' });
  member.vipUntil = new Date(Date.now() + 60000);
  await member.save();
  const vip = await request(app).get(access).set('Authorization', auth).expect(200);
  assert.deepEqual(vip.body.requiresUnlock, []);
  const response = await request(app).get('/api/v1/episodes/' + episodes[10].id + '/play')
    .set('Authorization', 'Bearer ' + createAccessToken(member)).expect(200);
  assert.equal(response.body.data.allowBanner, false);
  assert.equal(response.body.data.vipUntil, member.vipUntil.toISOString());
  const offers = await request(app).get('/api/v1/rewards/vip')
    .set('Authorization', 'Bearer ' + createAccessToken(member)).expect(200);
  assert.equal(offers.body.data.vipUntil, member.vipUntil.toISOString());
  await assert.rejects(rewards.authorizePlayback(member, episodes[11]), blocked);
  member.vipUntil = new Date(0);
  await assert.rejects(rewards.authorizePlayback(member, episodes[10]), { code: 'UNLOCK_REQUIRED' });
});

// Starting at episode ten is sufficient, and permanent grants survive gaps in earlier history.
test('continuation spends exactly 20 once and previously unlocked episodes stay selectable', async () => {
  const drama = await Drama.create({ title: 'Jump', status: 'published' });
  const episodes = await Episode.insertMany(Array.from({ length: 31 }, (_, index) => index + 1).filter(number => number !== 3).map(episodeNumber => ({
    dramaId: drama.id, episodeNumber, status: 'ready', hlsPath: 'a/master.m3u8',
  })));
  const [ten, eleven, twelve, thirteen] = episodes.slice(8, 12);
  const member = await User.create({ type: 'registered', coins: 20, unlocks: [thirteen.id] });
  const auth = 'Bearer ' + createAccessToken(member);
  const base = '/api/v1/rewards';
  await request(app).get('/api/v1/episodes/' + ten.id + '/play').set('Authorization', auth).set('DNT', '1').expect(200);
  assert.equal((await User.findById(member.id)).coins, 20);
  const access = await request(app).get(base + '/series/' + drama.id + '/access').set('Authorization', auth).expect(200);
  assert.deepEqual(access.body.data, [1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 13]);
  assert.deepEqual(access.body.requiresUnlock, [11]);
  await rewards.authorizePlayback(member, thirteen);
  await assert.rejects(rewards.authorizePlayback(member, twelve), { code: 'PREVIOUS_EPISODE_REQUIRED' });
  for (const [episode, spent] of [[eleven, 20], [thirteen, 0], [eleven, 0]]) {
    const response = await request(app).post(base + '/unlock').set('Authorization', auth).send({ episodeId: episode.id }).expect(200);
    assert.equal(response.body.data.coinsSpent, spent);
    await request(app).get('/api/v1/episodes/' + episode.id + '/play').set('Authorization', auth).set('DNT', '1').expect(200);
  }
  const updated = await request(app).get(base + '/series/' + drama.id + '/access').set('Authorization', auth).expect(200);
  // Starting both 11 and the permanently unlocked 13 exposes their paid successors.
  assert.deepEqual(updated.body.requiresUnlock, [12, 14]);
  const saved = await User.findById(member.id);
  assert.equal(saved.coins, 0);
  assert.equal(saved.unlocks.length, 2);
});

// Count a resumed second half once even if the first half was replayed.
test('resuming and replaying partial episodes', async () => {
  const user = await User.create({ type: 'registered' });
  const drama = await Drama.create({ title: 'Resume', status: 'published' });
  const episode = await Episode.create({ dramaId: drama.id, episodeNumber: 1, durationSeconds: 100 });
  for (const start of [0, 0, 50]) {
    const playbackId = await startPlayback(episode, user);
    await ViewEvent.updateOne({ playbackId }, { startedAt: new Date(Date.now() - 60000) });
    await recordView(user, { playbackId, activeSeconds: 50, uniqueSeconds: 50, ranges: [[start, start + 50]] });
    assert.equal((await User.findById(user.id)).completedEpisodes.length, start === 50 ? 1 : 0);
  }
});

// Verify duplicate store notifications and multiple pass terms against the database.
test('authenticated store grants are atomic', async () => {
  process.env.REVENUECAT_WEBHOOK_SECRET = 'test-only';
  const user = await User.create({ type: 'registered' });
  const path = '/api/v1/rewards/purchases';
  const event = { type: 'NON_RENEWING_PURCHASE', store: 'PLAY_STORE', environment: 'PRODUCTION',
    app_user_id: user.id, purchased_at_ms: Date.now(), product_id: 'mint_coins_100', transaction_id: 'coins' };
  await request(app).post(path).send({ event }).expect(401);
  // Deliver a provider-authenticated notification.
  function deliver() {
    return request(app).post(path).set('Authorization', 'Bearer test-only').send({ event }).expect(200);
  }
  await Promise.all([deliver(), deliver()]);
  assert.equal((await User.findById(user.id)).coins, 100);
  for (const term of ['weekly', 'monthly', 'yearly']) {
    event.product_id = 'mint_vip_' + term;
    event.transaction_id = term;
    await Promise.all([deliver(), deliver()]);
  }
  const member = await User.findById(user.id);
  assert.equal(member.vipUntil.getTime(), event.purchased_at_ms + 402 * 86400000);
  assert.equal(member.vipStartedAt.getTime(), event.purchased_at_ms);
  const profile = await request(app).get('/api/v1/me').set('Authorization', 'Bearer ' + createAccessToken(member)).expect(200);
  assert.equal(profile.body.data.vipStartedAt, member.vipStartedAt.toISOString());
  assert.equal(profile.body.data.vipUntil, member.vipUntil.toISOString());
  assert.equal(member.purchaseIds.length, 4);
});

// Duplicate signed deliveries cannot earn a second daily award.
test('free check-in and two optional matching ads per UTC day', async () => {
  await installRewards();
  const user = await User.create({ type: 'registered' });
  const ad = { kind: 'checkin', userId: user.id, transaction: 'check', id: today() };
  await rewards.rewardAd({ ...ad, id: '2020-01-01' });
  assert.equal((await User.findById(user.id)).coins, 0);
  await rewards.rewardAd(ad);
  await rewards.checkin(user);
  await Promise.all(['one', 'one', 'two', 'three'].map(transaction => rewards.rewardAd({ ...ad, transaction })));
  const completed = await User.findById(user.id);
  assert.equal(completed.coins, 0);
  assert.equal(completed.pendingRewards.length, 3);
  assert.ok(completed.pendingRewards.every(item => item.coins === 10));
  await rewards.collect(completed, { rewardId: completed.pendingRewards[0].id });
  assert.equal((await User.findById(user.id)).coins, 10);
});

// Verify registration age, delayed delivery and one-time use.
test('welcome VIP is available once for exactly seven days after registration', async () => {
  const { productsFor, receivePurchase } = require('../src/services/purchase.service');
  process.env.REVENUECAT_WEBHOOK_SECRET = 'test-only';
  const week = 7 * 86400000;
  const start = Date.now() - week - 1000;
  const user = await User.create({ type: 'registered', registeredAt: new Date(start),
    createdAt: new Date(start - week) });
  const weekly = productsFor(user, start).find(item => item.days === 7);
  assert.equal(weekly.price, 600);
  assert.equal(weekly.offer.price, 399);
  assert.equal(weekly.offer.expiresAt.getTime(), start + week);
  assert.equal(productsFor(user, start + week).some(item => item.offer), false);
  const event = { type: 'NON_RENEWING_PURCHASE', store: 'PLAY_STORE', environment: 'PRODUCTION',
    app_user_id: user.id, purchased_at_ms: start + week, product_id: weekly.offer.id, transaction_id: 'welcome' };
  const header = 'Bearer test-only';
  await assert.rejects(receivePurchase(header, event), { statusCode: 409 });
  event.purchased_at_ms--;
  await Promise.all([receivePurchase(header, event), receivePurchase(header, event)]);
  await assert.rejects(receivePurchase(header, { ...event, transaction_id: 'second' }), { statusCode: 409 });
  const saved = await User.findById(user.id);
  assert.equal(saved.vipUntil.getTime(), event.purchased_at_ms + week);
  assert.equal(productsFor(saved, event.purchased_at_ms).some(item => item.offer), false);
});
