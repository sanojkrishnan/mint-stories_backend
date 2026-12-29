const assert = require('node:assert/strict');
const { test } = require('node:test');
const request = require('supertest');
const { Readable } = require('node:stream');
const { createApp } = require('../src/app');
const { useAnalyticsDatabase } = require('../test-support/analyticsDatabase');
const { createAccessToken } = require('../src/services/token.service');
const { qualities } = require('../src/config/videoQuality');
const Episode = require('../src/models/Episode');
const User = require('../src/models/User');
const Drama = require('../src/models/Drama');

useAnalyticsDatabase();

// Exercise the authenticated preference through the same signed routes used by the app.
test('quality follows one user and drama across episodes and temporary fallback', async () => {
  const app = createApp({ storageService: {
    // Return a manual playlist so nested segment signatures can be verified.
    async getObject(key) {
      if (key.endsWith('master.m3u8')) {
        return Readable.from([Buffer.from('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2500000\n720p/index.m3u8\n' +
          '#EXT-X-STREAM-INF:BANDWIDTH=5000000\n1080p/index.m3u8\n')]);
      }
      assert.ok(key.endsWith('1080p/index.m3u8'));
      return Readable.from([Buffer.from('#EXTM3U\n#EXTINF:4,\n00000.ts\n')]);
    },
  } });
  const member = await User.create({ type: 'registered', vipUntil: new Date(Date.now() + 120000) });
  const viewer = 'Bearer ' + createAccessToken(member);
  const other = 'Bearer ' + createAccessToken(await User.create({ type: 'guest' }));
  const drama = await Drama.create({ title: 'Series', status: 'published' });
  const separate = await Drama.create({ title: 'Other', status: 'published' });
  const fields = { dramaId: drama.id, status: 'ready', durationSeconds: 60, hlsPath: 'a/master.m3u8' };
  const first = await Episode.create({ ...fields, episodeNumber: 1, qualities });
  const second = await Episode.create({ ...fields, episodeNumber: 2, qualities });
  const older = await Episode.create({ ...fields, episodeNumber: 3 });
  // Keep the first three episodes free for the cross-account quality checks.
  await Episode.insertMany([4, 5, 6, 7, 8, 9].map(episodeNumber => ({ ...fields, episodeNumber })));
  const different = await Episode.create({ ...fields, dramaId: separate.id, episodeNumber: 1, qualities });

  await User.updateMany({ type: 'guest' }, { $set: { completedEpisodes: [first._id, second._id] } });

  // Address episodes by their saved IDs.
  function path(episode) {
    return '/api/v1/episodes/' + episode.id;
  }

  // Read the viewer-specific grant and optionally renew the same play.
  async function play(episode, owner = viewer, playbackId) {
    const call = request(app).get(path(episode) + '/play').set('Authorization', owner);
    if (playbackId) call.set('X-Playback-Id', playbackId);
    const response = await call.expect(200);
    return response.body.data;
  }

  const initial = await play(first);
  assert.match(initial.url, /master\.m3u8\?/);
  assert.equal(initial.quality, 'auto');
  assert.deepEqual(initial.qualities, ['144p', '240p', '360p', '480p', '540p', '720p', '1080p']);
  const url = path(first) + '/quality';
  await request(app).put(url).send({ quality: '144p' }).expect(401);
  await request(app).put(url).set('Authorization', other).send({ quality: '1080p' }).expect(403);
  const standard = new URL((await play(first, other)).url);
  const standardList = await request(app).get(standard.pathname + standard.search).expect(200);
  assert.match(standardList.text, /720p/);
  assert.doesNotMatch(standardList.text, /1080p|5000000/);
  await request(app).get(standard.pathname + standard.search + '&vip=1').expect(403);
  const premium = new URL(initial.url);
  assert.ok(Number(premium.searchParams.get('expires')) <= Math.ceil(member.vipUntil.getTime() / 1000));
  const premiumList = await request(app).get(premium.pathname + premium.search).expect(200);
  assert.match(premiumList.text, /1080p/);
  const child = new URL(premiumList.text.trim().split('\n').at(-1));
  await request(app).get(child.pathname + child.search).expect(200);
  child.searchParams.delete('vip');
  await request(app).get(child.pathname + child.search).expect(403);
  await request(app).put(url).set('Authorization', viewer).send({ quality: '8K' }).expect(400);
  await request(app).put(url).set('Authorization', viewer).send({ quality: '1080p' }).expect(200);
  const renewed = await play(first, viewer, initial.playbackId);
  assert.equal(renewed.playbackId, initial.playbackId);
  const manual = new URL(renewed.url);
  assert.match(manual.pathname, /1080p\/index\.m3u8$/);
  const variant = await request(app).get(manual.pathname + manual.search).expect(200);
  assert.match(variant.text, /1080p\/00000\.ts\?expires=\d+&signature=/);
  assert.equal((await play(second)).quality, '1080p');
  assert.equal((await play(second, other)).quality, 'auto');
  assert.equal((await play(different)).quality, 'auto');
  const fallback = await play(older);
  assert.equal(fallback.quality, 'auto');
  assert.equal(fallback.preferred, '1080p');
  await request(app).put(path(older) + '/quality').set('Authorization', viewer).send({ quality: '144p' }).expect(400);
  assert.equal((await play(first)).quality, '1080p');
  await User.updateOne({ _id: member.id }, { $set: { vipUntil: new Date(0) } });
  const expired = await play(first);
  assert.equal(expired.preferred, '1080p');
  assert.equal(expired.quality, 'auto');
  await request(app).put(url).set('Authorization', viewer).send({ quality: '1080p' }).expect(403);
  await request(app).put(url).set('Authorization', viewer).send({ quality: 'auto' }).expect(200);
  assert.equal((await play(second)).quality, 'auto');
});
