const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const request = require('supertest');
const { randomBytes } = require('node:crypto');
const { productionSettings } = require('../src/config/production');
const { installSecurity } = require('../src/middleware/security');
const { createApp } = require('../src/app');

// Validate the production contract without reading deployment credentials.
test('production rejects insecure settings and shared signing keys', () => {
  const config = {
    TRUSTED_PROXY_IPS: '127.0.0.1', API_PUBLIC_BASE_URL: 'https://api.example.com/api/v1',
    OTP_DELIVERY_URL: 'https://otp.example.com/send', OTP_DELIVERY_TOKEN: 'test',
    MONGODB_URI: 'mongodb://db.example.com/app',
  };
  for (const key of ['JWT_ACCESS_SECRET', 'JWT_ADMIN_SECRET', 'OTP_HASH_SECRET', 'PLAYBACK_SIGNING_SECRET', 'OFFER_HISTORY_SECRET']) {
    config[key] = randomBytes(32).toString('hex');
  }
  const origins = ['https://admin.example.com'];
  assert.deepEqual(productionSettings(config, origins), ['127.0.0.1']);
  assert.throws(() => productionSettings(config, ['*']));
  for (const change of [
    { JWT_ADMIN_SECRET: config.JWT_ACCESS_SECRET }, { TRUSTED_PROXY_IPS: '*' },
    { API_PUBLIC_BASE_URL: 'http://api.example.com' }, { OTP_DELIVERY_TOKEN: '' },
    { MONGODB_URI: 'mongodb://db.example.com/app?tls=false' },
  ]) assert.throws(() => productionSettings({ ...config, ...change }, origins));
});

// Only accept forwarded HTTPS from configured ingress servers.
test('production transport and cache policy', async () => {
  const app = express();
  installSecurity(app, { nodeEnv: 'production', trustedProxies: ['127.0.0.1'] });
  await request(app).get('/api/v1/me').expect(403);
  await request(app).get('/api/v1/me').set('X-Forwarded-Proto', 'https')
    .expect('Cache-Control', 'private, no-store').expect(404);
  app.set('trust proxy', ['192.0.2.1']);
  await request(app).get('/api/v1/me').set('X-Forwarded-Proto', 'https').expect(403);
});

// Validate the request budget without authenticating against any account.
test('admin login budget and oversized JSON responses', async () => {
  const client = request(createApp());
  for (let count = 0; count < 10; count++) {
    await client.post('/api/v1/admin/login').send({}).expect(400);
  }
  await client.post('/api/v1/admin/login').send({}).expect(429);
  await client.post('/api/v1/auth/guest').send({ value: 'x'.repeat(103000) }).expect(413);
});
