const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { Readable } = require('node:stream');
const request = require('supertest');
const { createApp } = require('../src/app');
const { createStorageService } = require('../src/services/storage.service');
const { createAdminMediaService } = require('../src/services/adminMedia.service');
const { createAccessToken } = require('../src/services/token.service');
const { mediaWorkspace } = require('../src/config/mediaWorkspace');
const { validateRenditions } = require('../src/services/hlsManifest');
const { qualities } = require('../src/config/videoQuality');
const Episode = require('../src/models/Episode');
const Drama = require('../src/models/Drama');
const User = require('../src/models/User');
require('../test-support/analyticsDatabase').useAnalyticsDatabase();

// Emulate the R2 network boundary while using the actual storage adapter.
function testBucket(objects) {
  return createStorageService({ bucket: 'private-test', client: {
    // Store object bytes independently from local temporary files.
    async send({ input }) {
      assert.equal(input.Bucket, 'private-test');
      if (input.Body) {
        objects.set(input.Key, input);
        return {};
      }
      return { Body: Readable.from([objects.get(input.Key).Body]) };
    },
  } });
}

// Exercise the real encoder, R2 object names, signed streams and all manual choices.
test('play all seven portrait renditions after the workspace has been removed', async () => {
  const objects = new Map();
  const storageService = testBucket(objects);
  const app = createApp({ storageService });
  const drama = await Drama.create({ title: 'Portrait', status: 'published' });
  const episode = await Episode.create({ dramaId: drama.id, episodeNumber: 1 });
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'mint-test-'));
  const input = path.join(workspace, 'portrait.mp4');
  execFileSync(require('ffmpeg-static'), ['-loglevel', 'error', '-f', 'lavfi', '-i',
    'color=blue:size=180x320:rate=5', '-t', '1', '-c:v', 'libx264', input]);
  const saved = await createAdminMediaService({ storageService }).uploadEpisode(episode.id, { path: input });
  await assert.rejects(fs.access(workspace), { code: 'ENOENT' });
  assert.deepEqual([...saved.qualities], qualities);
  assert.equal(objects.get('covers/' + path.basename(saved.thumbnailUrl)).ContentType, 'image/jpeg');
  const thumbnail = await require('sharp')(objects.get('covers/' + path.basename(saved.thumbnailUrl)).Body).metadata();
  assert.equal(thumbnail.width * 16, thumbnail.height * 9);
  assert.equal(objects.size, 16);
  // Check the decoded last frame, not just the presence of a filter in the command.
  for (const quality of qualities) {
    const key = path.posix.dirname(saved.hlsPath) + '/' + quality + '/00000.ts';
    const pixels = execFileSync(require('ffmpeg-static'), ['-loglevel', 'error', '-f', 'mpegts', '-i', 'pipe:0',
      '-vf', 'select=eq(n\\,4),scale=180:320,format=gray', '-frames:v', '1', '-f', 'rawvideo', 'pipe:1'],
    { input: objects.get(key).Body });
    assert.equal(pixels.length, 180 * 320);
    const bright = pixels.filter((level, index) => level > 65 && index % 180 < 84 && Math.abs(index / 180 - 160) < 10);
    assert.ok(bright.length > 25, quality + ' should show the watermark at center left');
    assert.ok(pixels.subarray(0, 180 * 100).every(level => level < 65));
  }
  const guest = 'Bearer ' + createAccessToken(await User.create({ type: 'guest' }));
  const viewer = 'Bearer ' + createAccessToken(await User.create({
    type: 'registered', vipUntil: new Date(Date.now() + 60000),
  }));
  const endpoint = '/api/v1/episodes/' + episode.id;

  // Request signed assets from the local API without disclosing the signature.
  function asset(uri) {
    const url = new URL(uri);
    return request(app).get(url.pathname + url.search).expect(200);
  }

  const denied = await request(app).put(endpoint + '/quality').set('Authorization', guest)
    .send({ quality: '1080p' }).expect(403);
  assert.equal(denied.body.code, 'VIP_REQUIRED');
  for (const quality of [...qualities, 'auto']) {
    await request(app).put(endpoint + '/quality').set('Authorization', viewer).send({ quality }).expect(200);
    const grant = await request(app).get(endpoint + '/play').set('Authorization', viewer).expect(200);
    assert.equal(grant.body.data.quality, quality);
    const manifest = await asset(grant.body.data.url);
    if (quality === 'auto') {
      for (const name of qualities) {
        assert.ok(manifest.text.includes('/' + name + '/index.m3u8?'));
        assert.ok(manifest.text.includes('RESOLUTION=' + parseInt(name, 10) + 'x'));
      }
    } else {
      const segment = manifest.text.split(/\r?\n/).find(line => line.startsWith('http'));
      assert.ok(segment.includes('/' + quality + '/00000.ts?'));
      await asset(segment).expect('Content-Type', /video\/mp2t/);
    }
  }
});

// Refuse a persistent production fallback or a playlist with missing media.
test('media workspaces and incomplete renditions fail closed', async () => {
  await assert.rejects(mediaWorkspace('production', 'relative'), /tmpfs/);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mint-invalid-'));
  try {
    await fs.writeFile(path.join(directory, 'master.m3u8'), '#EXTM3U\n144p/index.m3u8\n');
    await assert.rejects(validateRenditions(directory), { code: 'ENOENT' });
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});
