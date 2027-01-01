const { generateKeyPairSync, randomBytes, randomUUID } = require('node:crypto');
const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const secret = randomBytes(40).toString('base64url');
Object.assign(process.env, {
  NODE_ENV: 'test', MEDIA_DELIVERY_MODE: 'edge', MEDIA_WORKER_BASE_URL: 'http://127.0.0.1:8787',
  MEDIA_STATUS_SECRET: secret, PLAYBACK_SIGNING_KEY_ID: 'test',
  PLAYBACK_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }),
});

const assert = require('node:assert/strict');
const { test } = require('node:test');
const request = require('supertest');
const app = require('../src/app');
const User = require('../src/models/User');
const Episode = require('../src/models/Episode');
const Drama = require('../src/models/Drama');
const ViewEvent = require('../src/models/ViewEvent');
const { createAccessToken } = require('../src/services/token.service');
require('../test-support/analyticsDatabase').useAnalyticsDatabase();

// Inspect only non-sensitive claims in the response of the local test server.
function claims(response) {
  const url = new URL(response.body.data.url);
  assert.equal(url.origin, 'http://127.0.0.1:8787');
  return JSON.parse(Buffer.from(url.searchParams.get('token').split('.')[1], 'base64url'));
}

// Exercise the same authentication, access and analytics path as the mobile player.
test('edge renewal preserves the viewer and checks live publication and membership', async () => {
  const guest = await User.create({ type: 'guest' });
  const vipUntil = new Date(Date.now() + 90000);
  const user = await User.create({ type: 'registered', vipUntil, coins: 75 });
  const drama = await Drama.create({ title: 'Edge fixture', status: 'published' });
  const episode = new Episode({ dramaId: drama.id, episodeNumber: 1, status: 'ready',
    qualities: ['360p', '1080p'], durationSeconds: 90 });
  const version = randomUUID();
  episode.hlsPath = 'episodes/' + episode.id + '/' + version + '/master.m3u8';
  await episode.save();
  const statusPath = '/internal/media/' + episode.id + '/' + version;
  // The probe always uses an independent secret.
  const probe = () => request(app).head(statusPath).set('Authorization', 'Bearer ' + secret);
  // Keep the original login token even after revocation.
  const login = createAccessToken(user);
  const guestLogin = createAccessToken(guest);
  // Never automate coin purchase or a second unlock on renewal.
  const play = token => request(app).get('/api/v1/episodes/' + episode.id + '/play').set('Authorization', 'Bearer ' + token);
  await request(app).get('/api/v1/episodes/' + episode.id + '/stream/master.m3u8')
    .query({ expires: Math.floor(Date.now() / 1000) + 60, signature: 'A'.repeat(43) }).expect(404);
  await request(app).head(statusPath).expect(404);
  await probe().expect(204);
  assert.deepEqual(claims(await play(guestLogin).expect(200)).allowed, ['360p']);
  const first = await play(login).expect(200);
  const { playbackId } = first.body.data;
  assert.equal(claims(first).exp, Math.floor(vipUntil.getTime() / 1000));
  assert.ok(claims(first).allowed.includes('1080p'));
  const preference = '/api/v1/episodes/' + episode.id + '/quality';
  await request(app).put(preference).set('Authorization', 'Bearer ' + guestLogin).send({ quality: '1080p' }).expect(403);
  await request(app).put(preference).set('Authorization', 'Bearer ' + login).send({ quality: '1080p' }).expect(200);
  const manual = await play(login).set('X-Playback-Id', playbackId).expect(200);
  assert.deepEqual(claims(manual).allowed, ['1080p']);
  assert.ok(new URL(manual.body.data.url).pathname.endsWith('/1080p/index.m3u8'));
  await play(guestLogin).set('X-Playback-Id', playbackId).expect(404);
  await User.updateOne({ _id: user.id }, { $unset: { vipUntil: 1 } });
  const renewal = await play(login).set('X-Playback-Id', playbackId).expect(200);
  assert.equal(renewal.body.data.playbackId, playbackId);
  assert.deepEqual(claims(renewal).allowed, ['360p']);
  assert.equal(await ViewEvent.countDocuments({ episodeId: episode.id }), 2);
  assert.equal((await User.findById(user.id)).coins, 75);
  await User.updateOne({ _id: user.id }, { $inc: { sessionVersion: 1 } });
  await play(login).set('X-Playback-Id', playbackId).expect(401);
  await Drama.updateOne({ _id: drama.id }, { status: 'hidden' });
  await probe().expect(404);
  await play(guestLogin).expect(404);
  await Drama.updateOne({ _id: drama.id }, { status: 'published' });
  await Episode.updateOne({ _id: episode.id }, { hlsPath: episode.hlsPath.replace(version, randomUUID()) });
  await probe().expect(404);
});
