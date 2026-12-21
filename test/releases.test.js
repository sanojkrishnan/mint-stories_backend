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

// Exhausting a category or the entire unseen catalogue must not stop continuation.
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
  assert.equal((await request(app).get(url).set('Authorization', auth)).body.data._id, other.id);
  await WatchHistory.create({ userId: user.id, dramaId: other.id });
  assert.equal((await request(app).get(url).set('Authorization', auth)).body.data._id, target.id);
  const older = await Drama.create({ ...common, title: 'Earlier visit' });
  await Episode.create({ dramaId: older.id, episodeNumber: 1, status: 'ready', hlsPath: 'master.m3u8' });
  await WatchHistory.create({ userId: user.id, dramaId: older.id, updatedAt: new Date(1000) });
  assert.equal((await request(app).get(url).set('Authorization', auth)).body.data._id, older.id);
  await Episode.deleteMany({ dramaId: { $in: [older.id, target.id, other.id] } });
  assert.equal((await request(app).get(url).set('Authorization', auth)).body.data, null);
});

// Filter by viewer before sampling and never fall back to watched titles.
test('For You requires a playable opener and respects the entire viewer history', async () => {
  const viewer = await User.create({ type: 'guest' });
  const auth = 'Bearer ' + createAccessToken(viewer);
  const path = '/api/v1/for-you';
  for (const dramaId of await Drama.distinct('_id')) {
    await WatchHistory.create({ userId: viewer.id, dramaId });
  }
  await request(app).get(path).expect(401);
  for (const number of [1, 2]) {
    const drama = await Drama.create({ title: 'Show ' + number, status: 'published' });
    await Episode.create({ dramaId: drama.id, episodeNumber: number, status: 'ready', hlsPath: 'master.m3u8' });
    if (number === 1) {
      const result = await request(app).get(path).set('Authorization', auth).expect(200);
      assert.equal(result.body.data._id, drama.id);
      await WatchHistory.create({ userId: viewer.id, dramaId: drama.id });
    }
  }
  assert.equal((await request(app).get(path).set('Authorization', auth).expect(200)).body.data, null);
  assert.equal((await User.findById(viewer.id)).previews.length, 0);
});

// A cursor must cover the full catalogue even after every opener is in history.
test('For You feed pages all published first episodes without granting a preview', async () => {
  const path = '/api/v1/for-you/feed';
  await request(app).get(path).expect(401);
  const viewer = await User.create({ type: 'guest' });
  const auth = 'Bearer ' + createAccessToken(viewer);
  await request(app).get(path).query({ before: 'invalid' }).set('Authorization', auth).expect(400);
  const dramas = await Drama.insertMany(Array.from({ length: 24 }, (_, i) => ({
    title: 'Feed ' + i, status: i === 0 ? 'hidden' : 'published',
  })));
  await Episode.insertMany(dramas.map((drama, index) => ({
    dramaId: drama.id, status: 'ready', episodeNumber: index === 1 ? 2 : 1, hlsPath: 'private/master.m3u8',
  })));
  const ids = await Drama.distinct('_id');
  await WatchHistory.insertMany(ids.map(dramaId => ({ dramaId, userId: viewer.id })));
  const seen = new Set();
  let before;
  do {
    const result = await request(app).get(path).set('Authorization', auth).query({ before }).expect(200);
    for (const item of result.body.data.items) {
      assert.equal(item.firstEpisode.episodeNumber, 1);
      assert.equal(item.firstEpisode.hlsPath, undefined);
      assert.ok(!seen.has(item._id));
      seen.add(item._id);
    }
    before = result.body.data.nextCursor;
  } while (before);
  assert.ok(!seen.has(dramas[0].id) && !seen.has(dramas[1].id));
  for (const drama of dramas.slice(2)) assert.ok(seen.has(drama.id));
  assert.equal((await User.findById(viewer.id)).previews.length, 0);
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
  assert.equal(batches[0][0].data.releaseId, String((await releases.list())[0].id));
  await request(app).put(path).set('Authorization', auth).send({ token, enabled: false }).expect(200);
  assert.equal(await require('../src/models/Release').PushDevice.countDocuments({ token }), 0);
});

// Read receipts and bulk dismissal are private to the viewer and survive reopening the inbox.
test('unread releases paginate, open once and clear only through the displayed snapshot', async () => {
  const { Release } = require('../src/models/Release');
  const viewer = await User.create({ type: 'guest' });
  const second = await User.create({ type: 'guest' });
  const auth = 'Bearer ' + createAccessToken(viewer);
  const path = '/api/v1/me/notifications';
  const drama = await Drama.create({ title: 'Visible', status: 'published' });
  const hidden = await Drama.create({ title: 'Hidden', status: 'draft' });
  await Release.insertMany(Array.from({ length: 33 }, (_, i) => ({
    source: 'alert:' + i, dramaId: i === 32 ? hidden.id : drama.id,
  })));
  // Read one page without changing any receipts.
  async function page(before, token = auth) {
    return (await request(app).get(path).set('Authorization', token).query({ before }).expect(200)).body.data;
  }
  await request(app).get(path).expect(401);
  await request(app).put(path + '/clear').set('Authorization', auth).send({ releaseId: 'bad' }).expect(400);
  const first = await page();
  assert.equal(first.items.length, 30);
  assert.ok(first.items.every(item => item.title === 'Visible'));
  assert.equal((await page(first.nextCursor)).items.length, 2);
  for (let i = 0; i < 2; i++) {
    await request(app).put(path + '/open').set('Authorization', auth).send({ releaseId: first.items[1].id }).expect(200);
  }
  assert.ok(!(await page()).items.some(item => item.id === first.items[1].id));
  const later = await Release.create({ source: 'alert:new', dramaId: drama.id });
  await request(app).put(path + '/clear').set('Authorization', auth).send({ releaseId: first.items[0].id }).expect(200);
  assert.deepEqual((await page()).items.map(item => item.id), [later.id]);
  assert.equal((await page(undefined, 'Bearer ' + createAccessToken(second))).items.length, 30);
});
