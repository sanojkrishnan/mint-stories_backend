const assert = require('node:assert/strict');
const { test } = require('node:test');
const request = require('supertest');
const app = require('../src/app');
const User = require('../src/models/User');
const Drama = require('../src/models/Drama');
const Episode = require('../src/models/Episode');
const { EpisodeComment } = require('../src/models/EpisodeSocial');
const { createAccessToken } = require('../src/services/token.service');
const { useAnalyticsDatabase } = require('../test-support/analyticsDatabase');

useAnalyticsDatabase();

// Exercise authenticated interactions and visibility across viewers and episodes.
test('episode interactions preserve privacy, counts and cursor order', async () => {
  const user = await User.create({ type: 'registered', displayName: 'Sam' });
  const token = 'Bearer ' + createAccessToken(user);
  const guest = 'Bearer ' + createAccessToken(await User.create({ type: 'guest' }));
  const drama = await Drama.create({ title: 'Test', status: 'published' });
  const fields = { dramaId: drama._id, status: 'ready', hlsPath: 'a/master.m3u8', durationSeconds: 20 };
  const first = await Episode.create({ ...fields, episodeNumber: 1 });
  const second = await Episode.create({ ...fields, episodeNumber: 2 });
  const path = '/api/v1/episodes/' + first.id;
  const client = request(app);
  await client.get(path + '/social').expect(401);
  for (let attempt = 0; attempt < 2; attempt++) {
    await client.post(path + '/share').set('Authorization', token).expect(204).expect('X-Series-Shares', '1');
  }
  const ignored = await client.post(path + '/share').set('Authorization', guest).set('DNT', '1').expect(204);
  assert.equal(ignored.headers['x-series-shares'], undefined);
  await client.post(path + '/share').set('Authorization', guest).expect(204).expect('X-Series-Shares', '2');
  await client.post('/api/v1/favorites/' + drama.id).set('Authorization', token).expect(200);
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await client.put(path + '/like').set('Authorization', token).expect(200);
    assert.equal(result.body.data.likeCount, 1);
  }
  const other = await client.get(path + '/social').set('Authorization', guest).expect(200);
  assert.equal(other.body.data.liked, false);
  assert.equal(other.body.data.favorite, false);
  const next = await client.get('/api/v1/episodes/' + second.id + '/social').set('Authorization', token).expect(200);
  assert.equal(next.body.data.favorite, true);
  assert.equal(next.body.data.likeCount, 0);
  await client.delete(path + '/like').set('Authorization', token).expect(200);
  for (const text of ['  ', 'a'.repeat(501)]) {
    await client.post(path + '/comments').set('Authorization', token).send({ text }).expect(400);
  }
  await client.post(path + '/comments').set('Authorization', token).send({ text: ' Hello ' }).expect(201);
  await EpisodeComment.insertMany(Array(20).fill({ userId: user._id, episodeId: first._id, text: 'More' }));
  const page = await client.get(path + '/comments').set('Authorization', guest).expect(200);
  assert.equal(page.body.data.items.length, 20);
  const older = await client.get(path + '/comments?before=' + page.body.data.next).set('Authorization', guest).expect(200);
  const [comment] = older.body.data.items;
  assert.equal(comment.author, 'Sam');
  assert.equal(comment.text, 'Hello');
  assert.equal(comment.userId, undefined);
  const state = await client.get(path + '/social').set('Authorization', token).expect(200);
  assert.equal(state.body.data.likeCount, 0);
  assert.equal(state.body.data.commentCount, 21);
  await Drama.updateOne({}, { status: 'hidden' });
  await client.put(path + '/like').set('Authorization', token).expect(404);
});

// Return only published cards for the signed-in viewer and keep raw history compatible.
test('Library batches visible series and preserves viewer boundaries', async () => {
  const user = await User.create({ type: 'guest' });
  const token = 'Bearer ' + createAccessToken(user);
  const drama = await Drama.create({ title: 'Library', status: 'published' });
  const hidden = await Drama.create({ title: 'Private', status: 'hidden' });
  for (const model of [require('../src/models/Favorite'), require('../src/models/WatchHistory')]) {
    await model.create({ userId: user._id, dramaId: drama._id, lastEpisodeNumber: 2 });
    await model.create({ userId: user._id, dramaId: hidden._id, lastEpisodeNumber: 3 });
  }
  for (const segment of ['history', 'favorites']) {
    const path = '/api/v1/me/' + segment;
    const response = await request(app).get(path + '?includeStories=true').set('Authorization', token).expect(200);
    const { items } = response.body.data;
    assert.equal(items.length, 1);
    assert.equal(items[0]._id, drama.id);
    assert.equal(items[0].viewCount, 0);
    assert.equal(items[0].userId, undefined);
    if (segment === 'history') assert.equal(items[0].lastEpisodeNumber, 2);
    const raw = await request(app).get(path).set('Authorization', token).expect(200);
    assert.equal(raw.body.data.items.length, 2);
  }
});
