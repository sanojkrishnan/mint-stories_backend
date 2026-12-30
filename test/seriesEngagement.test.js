const assert = require('node:assert/strict');
const { test } = require('node:test');
const request = require('supertest');
const app = require('../src/app');
const User = require('../src/models/User');
const Drama = require('../src/models/Drama');
const Episode = require('../src/models/Episode');
const { createAccessToken } = require('../src/services/token.service');
const { getAnalytics } = require('../src/services/adminAnalytics.service');
require('../test-support/analyticsDatabase').useAnalyticsDatabase();

// Exercise the two clients against the same bookmarks and deduplicated shares.
test('two distinct episodes save once, respects removal and reports matching counts', async () => {
  const viewer = await User.create({ type: 'registered' });
  const member = 'Bearer ' + createAccessToken(viewer);
  const guest = 'Bearer ' + createAccessToken(await User.create({ type: 'guest' }));
  const drama = await Drama.create({ title: 'Saved', status: 'published' });
  const episodes = await Episode.insertMany([1, 2].map(episodeNumber => ({
    dramaId: drama.id, episodeNumber, status: 'ready', hlsPath: 'a/master.m3u8',
  })));
  const [first, second] = episodes.map(item => '/api/v1/episodes/' + item.id);
  const client = request(app);
  // Playback can begin on any episode, while previews alone never save.
  async function start(path, auth) {
    const result = await client.post(path + '/social/start').set('Authorization', auth).expect(200);
    return result.body.data;
  }
  // Reproduce an older account with a stale marker and no corresponding bookmark.
  await User.collection.updateOne({ _id: viewer._id }, { $set: { autoSavedSeries: [drama._id] } });
  const library = '/api/v1/me/favorites?dramaId=' + drama.id;
  const preview = await client.get(first + '/social').set('Authorization', member).expect(200);
  assert.equal(preview.body.data.saveCount, 0);
  assert.equal((await start(first, guest)).saveCount, 0);
  assert.equal((await start(first, guest)).favorite, false);
  assert.equal((await start(second, guest)).saveCount, 1);
  await client.delete('/api/v1/favorites/' + drama.id).set('Authorization', guest).expect(200);
  assert.equal((await start(second, member)).favorite, false);
  assert.equal((await start(first, member)).saveCount, 1);
  assert.equal((await client.get(library).set('Authorization', member)).body.data.items.length, 1);
  for (const path of [first, second, second]) {
    await client.post(path + '/share').set('Authorization', member).expect(204);
  }
  const state = await start(second, guest);
  assert.equal(state.favorite, false);
  assert.equal(state.shareCount, 2);
  const summary = await getAnalytics('summary', {}, drama.id, 'admin');
  assert.equal(summary.favorites, 1);
  assert.equal(summary.shares, state.shareCount);
  await client.delete('/api/v1/favorites/' + drama.id).set('Authorization', member).expect(200);
  assert.equal((await start(first, member)).saveCount, 0);
  assert.equal((await client.get(library).set('Authorization', member)).body.data.items.length, 0);
  await client.post('/api/v1/favorites/' + drama.id).set('Authorization', member).expect(200);
  assert.equal((await start(second, member)).saveCount, 1);
});
