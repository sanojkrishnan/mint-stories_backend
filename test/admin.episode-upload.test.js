const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const test = require('node:test');
const request = require('supertest');
const { createApp } = require('../src/app');
const { createAdminMediaService } = require('../src/services/adminMedia.service');
const { createAdminToken } = require('../src/services/token.service');
const { createFakeAdminModels } = require('../test-support/fakeAdminModels');

/** Builds an upload test app with fake storage and a deterministic HLS transcoder. */
function createTestContext() {
  const admin = { _id: '000000000000000000000101', email: 'admin@example.com', role: 'super_admin' };
  const episode = {
    _id: '000000000000000000000301',
    dramaId: '000000000000000000000201',
    episodeNumber: 1,
    status: 'processing',
  };
  const models = createFakeAdminModels({ admins: [admin], episodes: [episode] });
  const uploads = [];
  /** Writes test playlist files instead of invoking FFmpeg. */
  async function fakeTranscoder(_input, outputDirectory) {
    await fs.writeFile(path.join(path.dirname(outputDirectory), 'thumbnail.jpg'), 'preview');
    await fs.mkdir(outputDirectory, { recursive: true });
    await fs.writeFile(path.join(outputDirectory, 'master.m3u8'), '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=700000\n360p/index.m3u8\n');
    await fs.mkdir(path.join(outputDirectory, '360p'));
    await fs.writeFile(path.join(outputDirectory, '360p', 'index.m3u8'), '#EXTM3U\n#EXTINF:4,\n00000.ts\n#EXT-X-ENDLIST\n');
    await fs.writeFile(path.join(outputDirectory, '360p', '00000.ts'), 'segment');
  }

  const storageService = {
    // Check that the preview is published outside the private playlists.
    async uploadFile(source, key) {
      assert.match(key, /^covers\/[a-f0-9-]{36}\.jpg$/);
      assert.equal(await fs.readFile(source, 'utf8'), 'preview');
    },
    /** Records the output folder and storage prefix supplied by the media service. */
    async uploadDirectory(directory, prefix) {
      uploads.push({ directory, prefix });
    },
  };
  const adminMediaService = createAdminMediaService({
    EpisodeModel: models.EpisodeModel,
    storageService,
    transcoder: fakeTranscoder,
  });
  const app = createApp({
    adminUserModel: models.AdminUserModel,
    EpisodeModel: models.EpisodeModel,
    adminMediaService,
  });
  return { app, episode, models, uploads, token: createAdminToken(admin) };
}

/** Verifies upload transcodes via the injected adapter, stores HLS, and marks ready. */
test('POST /api/v1/admin/episodes/:id/upload stores HLS and marks the episode ready', async () => {
  const { app, episode, uploads, token } = createTestContext();
  const response = await request(app)
    .post(`/api/v1/admin/episodes/${episode._id}/upload`)
    .set('Authorization', `Bearer ${token}`)
    .attach('video', Buffer.from('test video input'), { filename: 'source.mp4', contentType: 'video/mp4' });

  assert.equal(response.status, 200);
  assert.equal(response.body.data.status, 'ready');
  assert.match(response.body.data.hlsPath, /^episodes\/.+\/master\.m3u8$/);
  assert.match(response.body.data.thumbnailUrl, /^\/api\/v1\/covers\/[a-f0-9-]{36}\.jpg$/);
  assert.equal(uploads.length, 1);
  assert.deepEqual(response.body.data.qualities, ['360p']);
  await assert.rejects(fs.access(uploads[0].directory), { code: 'ENOENT' });
});

/** Verifies upload routes require admin auth and a multipart video file. */
test('POST /api/v1/admin/episodes/:id/upload rejects missing auth and missing video', async () => {
  const { app, episode, token } = createTestContext();
  const unauthorized = await request(app).post(`/api/v1/admin/episodes/${episode._id}/upload`);
  const missing = await request(app)
    .post(`/api/v1/admin/episodes/${episode._id}/upload`)
    .set('Authorization', `Bearer ${token}`);

  assert.equal(unauthorized.status, 401);
  assert.equal(missing.status, 400);
});
