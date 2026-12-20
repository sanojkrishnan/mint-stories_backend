const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const test = require('node:test');
const request = require('supertest');
const { createApp } = require('../src/app');
const { createPlaybackService } = require('../src/services/playback.service');

require('../test-support/analyticsDatabase').useAnalyticsDatabase();

/** Builds a public playback app with one ready episode and in-memory HLS assets. */
async function createTestContext() {
  const drama = await require('../src/models/Drama').create({ title: 'Test', status: 'published' });
  const viewer = await require('../src/models/User').create({ type: 'guest' });
  const auth = 'Bearer ' + require('../src/services/token.service').createAccessToken(viewer);
  const episode = { dramaId: drama.id, episodeNumber: 1,
    _id: '000000000000000000000301',
    status: 'ready',
    hlsPath: 'episodes/000000000000000000000301/run-1/master.m3u8',
  };
  const assets = new Map([
    [episode.hlsPath, '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\n360p/index.m3u8\n'],
    ['episodes/000000000000000000000301/run-1/360p/index.m3u8', '#EXTM3U\n#EXTINF:4.0,\n00001.ts\n'],
    ['episodes/000000000000000000000301/run-1/360p/00001.ts', 'test media segment'],
  ]);
  const playbackService = createPlaybackService({
    EpisodeModel: { findById: async (id) => String(id) === episode._id ? episode : null },
    storageService: {
      /** Returns one in-memory playlist or segment as a stream. */
      async getObject(key) {
        if (!assets.has(key)) throw new Error('Missing fake asset.');
        return Readable.from([Buffer.from(assets.get(key))]);
      },
    },
    signingSecret: 'test-only-playback-signing-secret',
    publicBaseUrl: '',
  });
  return { auth, app: createApp({ playbackService }), episode };
}

/** Verifies playback URLs expire, sign manifests, and sign referenced child assets. */
test('GET /api/v1/episodes/:id/play returns a signed HLS URL with signed children', async () => {
  const { app, episode, auth } = await createTestContext();
  const response = await request(app).get(`/api/v1/episodes/${episode._id}/play`).set('Authorization', auth).set('DNT', '1');
  const masterUrl = new URL(response.body.data.url);
  const master = await request(app).get(`${masterUrl.pathname}${masterUrl.search}`);
  const childUrl = new URL(master.text.trim().split('\n').at(-1));
  const variant = await request(app).get(`${childUrl.pathname}${childUrl.search}`);
  const segmentUrl = new URL(variant.text.trim().split('\n').at(-1));
  const segment = await request(app).get(`${segmentUrl.pathname}${segmentUrl.search}`);

  assert.equal(response.status, 200);
  assert.ok(response.body.data.expiresAt);
  assert.match(master.text, /EXT-X-STREAM-INF/);
  assert.match(childUrl.search, /signature=/);
  assert.match(segmentUrl.search, /signature=/);
  assert.equal(segment.status, 200);
  assert.equal(segment.body.toString(), 'test media segment');
});

/** Verifies unready episodes and tampered playback signatures are denied. */
test('playback rejects unready episodes and invalid signatures', async () => {
  const { app, episode, auth } = await createTestContext();
  const invalid = await request(app).get(
    `/api/v1/episodes/${episode._id}/stream/master.m3u8?expires=9999999999&signature=${'A'.repeat(43)}`,
  );
  const originalStatus = episode.status;
  episode.status = 'processing';
  const unavailable = await request(app).get(`/api/v1/episodes/${episode._id}/play`).set('Authorization', auth).set('DNT', '1');
  episode.status = originalStatus;

  assert.equal(invalid.status, 403);
  assert.equal(unavailable.status, 404);
});
