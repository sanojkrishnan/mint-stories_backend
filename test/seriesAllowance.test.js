const assert = require('node:assert/strict');
const test = require('node:test');
const request = require('supertest');
const app = require('../src/app');
const Drama = require('../src/models/Drama');
const Episode = require('../src/models/Episode');
const User = require('../src/models/User');
const { createAccessToken } = require('../src/services/token.service');
const rewards = require('../src/services/reward.service');
require('../test-support/analyticsDatabase').useAnalyticsDatabase();

// Deliberately disagree with the legacy free flag and the declared series length.
async function createSeries(count) {
  const drama = await Drama.create({ title: 'Allowance ' + count, status: 'published', totalEpisodes: 60 });
  const episodes = await Episode.insertMany(Array.from({ length: count }, (_, index) => ({
    dramaId: drama.id, episodeNumber: index + 1, isFree: index > 0, status: 'ready', hlsPath: 'a/master.m3u8',
  })));
  return { drama, episodes };
}

// Check both sides of the free boundary and cap for each series independently.
test('only ready videos contribute to the free third, capped at ten', async () => {
  const user = await User.create({ type: 'guest' });
  for (const [count, expected] of [[0, 0], [1, 1], [2, 1], [5, 1], [6, 2], [12, 4], [29, 9], [30, 10], [45, 10]]) {
    const { drama, episodes } = await createSeries(count);
    await Episode.insertMany(['processing', 'hidden', 'ready'].map((status, index) => ({
      dramaId: drama.id, episodeNumber: count + index + 1, status, hlsPath: index === 2 ? '' : 'a/master.m3u8',
    })));
    const access = await rewards.episodeAccess(user, { id: drama.id });
    assert.equal(access.freeEpisodes, expected);
    assert.deepEqual(access.eligible, Array.from({ length: expected }, (_, index) => index + 1));
    if (expected) await rewards.authorizePlayback(user, episodes[expected - 1]);
    if (count > expected) await assert.rejects(rewards.authorizePlayback(user, episodes[expected]),
      { code: 'PREVIOUS_EPISODE_REQUIRED' });
  }
});

// Direct play, debit and verified ad grants must all enforce the same short-series boundary.
test('starting the final free episode makes only the next paid episode selectable', async () => {
  const { drama, episodes } = await createSeries(8);
  const user = await User.create({ type: 'registered', coins: 20 });
  const auth = 'Bearer ' + createAccessToken(user);
  const paid = episodes[2];
  const unlock = '/api/v1/rewards/unlock';
  const play = '/api/v1/episodes/' + paid.id + '/play';
  await request(app).get(play).set('Authorization', auth).expect(403);
  await request(app).post(unlock).set('Authorization', auth).send({ episodeId: paid.id }).expect(403);
  await assert.rejects(rewards.rewardAd({ kind: 'episode', id: paid.id, userId: user.id, transaction: 'early' }),
    { code: 'PREVIOUS_EPISODE_REQUIRED' });
  await request(app).get('/api/v1/episodes/' + episodes[1].id + '/play').set('Authorization', auth).set('DNT', '1').expect(200);
  const result = await request(app).get('/api/v1/rewards/series/' + drama.id + '/access').set('Authorization', auth).expect(200);
  assert.equal(result.body.freeEpisodes, 2);
  assert.deepEqual(result.body.data, [1, 2, 3]);
  assert.deepEqual(result.body.requiresUnlock, [3]);
  await request(app).get(play).set('Authorization', auth).expect(403);
  const payment = await request(app).post(unlock).set('Authorization', auth).send({ episodeId: paid.id }).expect(200);
  assert.equal(payment.body.data.coinsSpent, 20);
  await request(app).get(play).set('Authorization', auth).expect(200);
  assert.equal((await User.findById(user.id)).coins, 0);
});
