const assert = require('node:assert/strict');
const { test } = require('node:test');
const request = require('supertest');
const { Types } = require('mongoose');
const app = require('../src/app');
const User = require('../src/models/User');
const Drama = require('../src/models/Drama');
const Episode = require('../src/models/Episode');
const ViewEvent = require('../src/models/ViewEvent');
const { EpisodeLike, EpisodeShare } = require('../src/models/EpisodeSocial');
const { createAccessToken } = require('../src/services/token.service');
require('../test-support/analyticsDatabase').useAnalyticsDatabase();

// Create a series with a known number of qualified views.
async function series(title, views) {
  const drama = await Drama.create({ title, status: 'published' });
  const episode = await Episode.create({ dramaId: drama.id, episodeNumber: 1, status: 'ready' });
  for (let index = 0; index < views; index++) {
    await ViewEvent.create({ dramaId: drama.id, episodeId: episode.id, playbackId: title + index,
      viewerKey: 'viewer' + index, viewerType: 'guest', durationSeconds: 60, startedAt: new Date(),
      qualifiedAt: new Date(), expiresAt: new Date(Date.now() + 86400000) });
  }
  return episode;
}

// Check every tie-breaker, unlike behavior and daily share deduplication.
test('Home and Trending use likes, then views, then shares', async () => {
  await series('Ordinary', 1);
  const shared = await series('Shared', 1);
  await series('Watched', 2);
  const liked = await series('Liked', 0);
  const old = await series('Old', 0);
  await EpisodeLike.create({ episodeId: liked.id, userId: new Types.ObjectId() });
  await EpisodeLike.create({ episodeId: old.id, userId: new Types.ObjectId(),
    _id: Types.ObjectId.createFromTime(Math.floor(Date.now() / 1000) - 8 * 86400) });
  const guest = 'Bearer ' + createAccessToken(await User.create({ type: 'guest' }));
  const client = request(app);
  const path = '/api/v1/episodes/' + shared.id + '/share';
  await client.post(path).expect(401);
  await client.post(path).set('Authorization', guest).set('DNT', '1').expect(204);
  assert.equal(await EpisodeShare.countDocuments(), 0);
  await client.post(path).set('Authorization', guest).expect(204);
  await client.post(path).set('Authorization', guest).expect(204);
  assert.equal(await EpisodeShare.countDocuments(), 1);
  const expected = ['Liked', 'Watched', 'Shared', 'Ordinary'];
  const home = await client.get('/api/v1/home').expect(200);
  assert.deepEqual(home.body.data.trending.map(item => item.title), expected);
  const page = await client.get('/api/v1/home/trending').expect(200);
  assert.deepEqual(page.body.data.items.map(item => item.title), expected);
  await EpisodeLike.deleteOne({ episodeId: liked.id });
  const updated = await client.get('/api/v1/home/trending').expect(200);
  assert.deepEqual(updated.body.data.items.map(item => item.title), expected.slice(1));
});
