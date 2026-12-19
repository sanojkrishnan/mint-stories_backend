const assert = require('node:assert/strict');
const { test } = require('node:test');
const request = require('supertest');
const { Types } = require('mongoose');
const app = require('../src/app');
const User = require('../src/models/User');
const Drama = require('../src/models/Drama');
const Episode = require('../src/models/Episode');
const ViewEvent = require('../src/models/ViewEvent');
const { createAccessToken } = require('../src/services/token.service');
const { useAnalyticsDatabase } = require('../test-support/analyticsDatabase');

useAnalyticsDatabase();
const path = '/api/v1/analytics/view';

// Verify identity, category snapshots, qualification, replay and expiry.
test('POST /analytics/view records cumulative playback for its owner only', async () => {
  const user = await User.create({ type: 'guest' });
  const token = 'Bearer ' + createAccessToken(user);
  const category = new Types.ObjectId();
  const drama = await Drama.create({ title: 'Test', status: 'published', categoryIds: [category] });
  const episode = await Episode.create({
    dramaId: drama._id, episodeNumber: 1, status: 'ready', durationSeconds: 20, hlsPath: 'a/master.m3u8',
  });
  const play = '/api/v1/episodes/' + episode.id + '/play';
  await request(app).get(play).set('Authorization', token).set('DNT', '1').expect(200);
  assert.equal(await ViewEvent.countDocuments(), 0);
  const result = await request(app).get(play).set('Authorization', token).expect(200);
  const { playbackId } = result.body.data;
  assert.equal(result.body.data.vipUntil, null);
  const sample = { playbackId, activeSeconds: 20, uniqueSeconds: 18 };
  await request(app).get(play).set('Authorization', token).set('X-Playback-Id', playbackId).expect(200);
  await request(app).post(path).send(sample).expect(401);
  const other = await User.create({ type: 'guest' });
  await request(app).post(path).set('Authorization', 'Bearer ' + createAccessToken(other)).send(sample).expect(404);

  // Send an authenticated report.
  function report(body) {
    return request(app).post(path).set('Authorization', token).send(body);
  }

  await report({ ...sample, completed: true }).expect(400);
  await report(sample).expect(400);
  await Drama.updateOne({}, { categoryIds: [] });
  await ViewEvent.updateOne({}, { startedAt: new Date(Date.now() - 25000) });
  const partial = await report({ ...sample, activeSeconds: 9, uniqueSeconds: 8 }).expect(200);
  assert.equal(partial.body.data.qualified, false);
  const full = await report(sample).expect(200);
  assert.equal(full.body.data.completed, true);
  await report(sample).expect(200);
  const [event] = await ViewEvent.find();
  assert.equal(await ViewEvent.countDocuments(), 1);
  assert.ok(event.categoryIds[0].equals(category));
  assert.ok(event.episodeId.equals(episode._id));
  assert.ok(event.dramaId.equals(drama._id));
  assert.notEqual(event.viewerKey, user.id);
  await ViewEvent.updateOne({}, { startedAt: new Date(Date.now() - 86400001) });
  await report(sample).expect(404);
});

// Ensure short episodes watched at double speed still unlock the next one.
test('variable speed respects elapsed time and rejects excessive coverage', async () => {
  const user = await User.create({ type: 'guest' });
  const token = 'Bearer ' + createAccessToken(user);
  const drama = await Drama.create({ title: 'Fast', status: 'published' });
  const episode = await Episode.create({
    dramaId: drama._id, episodeNumber: 1, status: 'ready', durationSeconds: 12, hlsPath: 'fast/master.m3u8',
  });
  const play = await request(app).get('/api/v1/episodes/' + episode.id + '/play').set('Authorization', token).expect(200);
  const { playbackId } = play.body.data;
  await ViewEvent.updateOne({ playbackId }, { startedAt: new Date(Date.now() - 7000) });
  const sample = { playbackId, activeSeconds: 6, uniqueSeconds: 12, mediaSeconds: 12 };
  await request(app).post(path).set('Authorization', token).send({ ...sample, activeSeconds: 5 }).expect(400);
  const result = await request(app).post(path).set('Authorization', token).send(sample).expect(200);
  assert.equal(result.body.data.completed, true);
  assert.equal(result.body.data.activeSeconds, 6);
  assert.ok((await User.findById(user.id)).completedEpisodes.includes(episode._id));
});

// A second device and later replays must not inflate either reporting surface.
test('one qualifying episode view per account survives temporary event expiry', async () => {
  const { startPlayback, recordView } = require('../src/services/view.service');
  const { getSeriesViews } = require('../src/services/catalogueViews.service');
  const { getAnalytics } = require('../src/services/adminAnalytics.service');
  const drama = await Drama.create({ title: 'Repeat', status: 'published' });
  const episode = await Episode.create({ dramaId: drama._id, episodeNumber: 1, durationSeconds: 10 });
  const user = await User.create({ type: 'registered', email: 'repeat@example.com' });
  // Simulate a complete playback in a new session.
  async function play(viewer) {
    const playbackId = await startPlayback(episode, viewer);
    await ViewEvent.updateOne({ playbackId }, { startedAt: new Date(Date.now() - 12000) });
    return recordView(viewer, { playbackId, activeSeconds: 10, uniqueSeconds: 10 });
  }
  const results = await Promise.all([play(user), play(user), play(user)]);
  assert.equal(results.filter(result => result.qualified).length, 1);
  assert.ok(results.every(result => result.completed));
  assert.equal((await getSeriesViews([drama._id])).get(drama.id), 1);
  assert.equal((await getAnalytics('summary', {}, drama.id, 'editor')).views, 1);
  assert.equal((await play(await User.create({ type: 'guest' }))).qualified, true);
  assert.equal((await getSeriesViews([drama._id])).get(drama.id), 2);
  await ViewEvent.deleteMany({ episodeId: episode._id });
  assert.equal((await play(user)).qualified, false);
});

// Verify excessive invalid requests also consume the account quota.
test('POST /analytics/view throttles bursts', async () => {
  const token = 'Bearer ' + createAccessToken(await User.create({ type: 'guest' }));
  let response;
  for (let index = 0; index < 61; index++) {
    response = await request(app).post(path).set('Authorization', token).send({});
    if (response.status === 429) break;
  }
  assert.equal(response.status, 429);
});

// Both surfaces must count one short playback once, including after an early dashboard read.
test('short playback updates the live catalogue and current admin report once', async () => {
  const { getSeriesViews } = require('../src/services/catalogueViews.service');
  const { getAnalytics } = require('../src/services/adminAnalytics.service');
  const { startPlayback, recordView } = require('../src/services/view.service');
  const user = await User.create({ type: 'guest' });
  const drama = await Drama.create({ title: 'Short', status: 'published' });
  const episode = await Episode.create({ dramaId: drama._id, episodeNumber: 1, durationSeconds: 6 });
  const playbackId = await startPlayback(episode, user);
  await ViewEvent.updateOne({ playbackId }, { startedAt: new Date(Date.now() - 7000) });
  const initial = await getAnalytics('summary', {}, drama.id, 'editor');
  assert.equal(initial.views, 0);
  const sample = { playbackId, activeSeconds: 5.04, uniqueSeconds: 5.04 };
  await recordView(user, sample);
  await recordView(user, sample);
  assert.equal((await getSeriesViews([drama._id])).get(drama.id), 1);
  assert.equal((await getAnalytics('summary', {}, drama.id, 'editor')).views, 1);
  await recordView(user, { playbackId, activeSeconds: 5.8, uniqueSeconds: 5.8 });
  const final = await getAnalytics('summary', {}, drama.id, 'editor');
  assert.equal(final.views, 1);
  assert.equal(final.completions, 1);
});
