const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const request = require('supertest');
const sharp = require('sharp');
const { createApp } = require('../src/app');
const { createAdminToken, createAccessToken } = require('../src/services/token.service');
const { createStorageService } = require('../src/services/storage.service');
const { useAnalyticsDatabase } = require('../test-support/analyticsDatabase');
const Drama = require('../src/models/Drama');
const AdminUser = require('../src/models/AdminUser');

useAnalyticsDatabase();
const objects = new Map();
const client = {
  // Capture the actual storage commands without contacting a live bucket.
  async send({ input }) {
    if (input.Body) {
      assert.equal(input.ContentType, 'image/jpeg');
      objects.set(input.Key, input.Body);
      return {};
    }
    return { Body: Readable.from([objects.get(input.Key)]) };
  },
};
const app = createApp({ storageService: createStorageService({ client, bucket: 'test' }) });
let endpoint;
let drama;
let admin;
let authorization;

// Create one authenticated editor and a published title.
before(async () => {
  admin = await AdminUser.create({ email: 'cover@example.org', role: 'editor', passwordHash: 'unused' });
  authorization = 'Bearer ' + createAdminToken(admin);
  drama = await Drama.create({ title: 'Cover test', status: 'published' });
  endpoint = '/api/v1/admin/dramas/' + drama.id + '/cover';
});

// Produce real encoded bytes without relying on external artwork.
function image(format) {
  return sharp({ create: { width: 27, height: 48, channels: 3, background: '#3b82f6' } })
    .toFormat(format).toBuffer();
}

// Submit a multipart cover through the authenticated HTTP route.
function upload(bytes, contentType, target = app) {
  return request(target).post(endpoint).set('Authorization', authorization)
    .attach('cover', bytes, { filename: 'file.bin', contentType });
}

// Confirm authenticated roles and validate the path before processing any files.
test('POST cover requires an admin and a valid existing drama', async () => {
  await request(app).post(endpoint).expect(401);
  await request(app).post(endpoint).set('Authorization', 'Bearer ' + createAccessToken(admin)).expect(401);
  await request(app).post('/api/v1/admin/dramas/invalid/cover').set('Authorization', authorization).expect(400);
  await request(app).post('/api/v1/admin/dramas/' + admin.id + '/cover').set('Authorization', authorization)
    .attach('cover', await image('png'), 'test.png').expect(404);
  assert.equal(objects.size, 0);
});

// Reject unsupported, oversized, corrupt and mislabeled input.
test('POST cover validates one file and its contents before writing', async () => {
  const wide = await sharp({ create: { width: 160, height: 90, channels: 3, background: '#ffffff' } }).png().toBuffer();
  const rejected = await upload(wide, 'image/png').expect(400);
  assert.equal(rejected.body.code, 'INVALID_COVER_RATIO');
  const png = await image('png');
  await request(app).post(endpoint).set('Authorization', authorization).expect(400);
  await request(app).post(endpoint).set('Authorization', authorization)
    .attach('cover', png, 'a.png').attach('cover', png, 'b.png').expect(400);
  await upload(Buffer.alloc(5 * 1024 * 1024 + 1), 'image/png').expect(413);
  await upload(png, 'image/jpeg').expect(415);
  await upload(png, 'image/gif').expect(415);
  await upload(png.subarray(0, 35), 'image/png').expect(415);
  assert.equal(objects.size, 0);
});

// Landscape artwork must never overwrite or reuse the portrait slot.
test('featured covers enforce 16:9 and both images remain available', async () => {
  const path = endpoint.replace('/cover', '/featured-cover');
  await request(app).post(path).attach('cover', await image('png'), 'portrait.png').expect(401);
  await request(app).post(path).set('Authorization', authorization)
    .attach('cover', await image('png'), 'portrait.png').expect(400);
  const wide = await sharp({ create: { width: 320, height: 180, channels: 3, background: '#364153' } }).png().toBuffer();
  const result = await request(app).post(path).set('Authorization', authorization)
    .attach('cover', wide, 'featured.png').expect(200);
  const { featuredCoverUrl } = result.body.data;
  const updated = await upload(await image('jpeg'), 'image/jpeg').expect(200);
  assert.equal(updated.body.data.featuredCoverUrl, featuredCoverUrl);
  const banner = await request(app).get(featuredCoverUrl).expect(200);
  assert.equal((await sharp(banner.body).metadata()).width, 320);
  await request(app).get(updated.body.data.coverUrl).expect(200);
  const home = await request(app).get('/api/v1/home').expect(200);
  assert.equal(home.body.data.banners[0].featuredCoverUrl, featuredCoverUrl);
});

for (const format of ['jpeg', 'png', 'webp']) {
  // Check persistence, storage round trip and public catalogue visibility.
  test('POST and GET cover handle ' + format, async () => {
    const previous = (await Drama.findById(drama.id)).coverUrl;
    const result = await upload(await image(format), 'image/' + format).expect(200);
    const { coverUrl } = result.body.data;
    assert.match(coverUrl, /^\/api\/v1\/covers\/[a-f0-9-]{36}\.jpg$/);
    assert.equal((await Drama.findById(drama.id)).coverUrl, coverUrl);
    const response = await request(app).get(coverUrl).expect(200).expect('Content-Type', 'image/jpeg');
    assert.equal(response.headers['cross-origin-resource-policy'], 'cross-origin');
    assert.equal((await sharp(response.body).metadata()).height, 48);
    if (previous) await request(app).get(previous).expect(404);
    const home = await request(app).get('/api/v1/home').expect(200);
    const list = await request(app).get('/api/v1/dramas').expect(200);
    const detail = await request(app).get('/api/v1/dramas/' + drama.id).expect(200);
    assert.equal(home.body.data.banners[0].coverUrl, coverUrl);
    assert.equal(list.body.data.items[0].coverUrl, coverUrl);
    assert.equal(detail.body.data.coverUrl, coverUrl);
  });
}

// Ensure failed replacements preserve the prior cover and arbitrary keys are inaccessible.
test('storage outages preserve covers and unrelated paths are refused', async () => {
  const previous = (await Drama.findById(drama.id)).coverUrl;
  const broken = createApp({ storageService: {
    // Simulate the storage provider rejecting a write.
    async uploadFile() { throw new Error('offline'); },
  } });
  await upload(await image('jpeg'), 'image/jpeg', broken).expect(503);
  assert.equal((await Drama.findById(drama.id)).coverUrl, previous);
  await request(app).get('/api/v1/covers/master.m3u8').expect(404);
});
