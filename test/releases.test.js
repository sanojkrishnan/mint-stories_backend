const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const app = require('../src/app');
const Drama = require('../src/models/Drama');
const Category = require('../src/models/Category');
const Episode = require('../src/models/Episode');
const User = require('../src/models/User');
const WatchHistory = require('../src/models/WatchHistory');
const { createAccessToken } = require('../src/services/token.service');
const releases = require('../src/services/release.service');
const admin = require('../src/services/admin.service').createAdminService();
require('../test-support/analyticsDatabase').useAnalyticsDatabase();

// Only unseen published series with a playable opener qualify.
test('same-category continuation respects history and does not grant playback', async () => {
  const user = await User.create({ type: 'guest' });
  const auth = 'Bearer ' + createAccessToken(user);
  const category = new Category()._id;
  const common = { categoryIds: [category], status: 'published' };
  const source = await Drama.create({ ...common, title: 'Source' });
  const target = await Drama.create({ ...common, title: 'Next' });
  const hidden = await Drama.create({ ...common, status: 'hidden', title: 'Hidden' });
  const other = await Drama.create({ title: 'Other', status: 'published' });
  await Drama.create({ ...common, title: 'Empty' });
  for (const drama of [source, target, hidden, other]) {
    await Episode.create({ dramaId: drama.id, episodeNumber: 1, status: 'ready', hlsPath: 'master.m3u8' });
  }
  const url = '/api/v1/dramas/' + source.id + '/next';
  await request(app).get(url).expect(401);
  const response = await request(app).get(url).set('Authorization', auth).expect(200);
  assert.equal(response.body.data._id, target.id);
  assert.equal((await User.findById(user.id)).previews.length, 0);
  await WatchHistory.create({ userId: user.id, dramaId: target.id });
  assert.equal((await request(app).get(url).set('Authorization', auth)).body.data, null);
});

// Replacements and hidden content should never clutter the notification feed.
test('first publication, release deduplication and visibility', async () => {
  const drama = await admin.create(Drama, { title: 'Fresh', status: 'draft' });
  assert.equal((await releases.list()).length, 0);
  await admin.update(Drama, drama.id, { status: 'published' });
  await admin.update(Drama, drama.id, { status: 'published' });
  const episode = await Episode.create({ dramaId: drama.id, episodeNumber: 2, status: 'ready', hlsPath: 'a/master.m3u8' });
  await releases.publish(episode, true);
  await releases.publish(episode, true);
  assert.equal((await releases.list()).length, 2);
  await Episode.updateOne({ _id: episode.id }, { status: 'hidden' });
  assert.equal((await releases.list()).length, 1);
  await admin.update(Drama, drama.id, { status: 'hidden' });
  assert.equal((await releases.list()).length, 0);
});

// Simulate Expo delivery and verify that public release messages honor device opt-in.
test('device opt-in sends one notification per published series', { timeout: 10000 }, async context => {
  const viewer = await User.create({ type: 'guest' });
  const auth = 'Bearer ' + createAccessToken(viewer);
  const token = 'ExpoPushToken[local-test-device]';
  const path = '/api/v1/me/push';
  const batches = [];
  let received;
  const delivery = new Promise(resolve => { received = resolve; });
  // Record outgoing messages without using the network.
  context.mock.method(global, 'fetch', async (url, options) => {
    assert.equal(url, 'https://exp.host/--/api/v2/push/send');
    batches.push(JSON.parse(options.body));
    received();
    return Response.json({ data: [{ status: 'ok' }] });
  });
  await request(app).put(path).send({ token, enabled: true }).expect(401);
  await request(app).put(path).set('Authorization', auth).send({ token: 'invalid', enabled: true }).expect(400);
  await request(app).put(path).set('Authorization', auth).send({ token, enabled: true }).expect(200);
  const drama = await admin.create(Drama, { title: 'Alert', status: 'published' });
  await releases.publish(drama);
  await delivery;
  assert.equal(batches.length, 1);
  assert.equal(batches[0][0].to, token);
  assert.equal(batches[0][0].data.dramaId, drama.id);
  await request(app).put(path).set('Authorization', auth).send({ token, enabled: false }).expect(200);
  assert.equal(await require('../src/models/Release').PushDevice.countDocuments({ token }), 0);
});
