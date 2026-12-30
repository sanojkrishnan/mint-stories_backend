const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const request = require('supertest');
const { createApp } = require('../src/app');
const { createAuthService } = require('../src/services/auth.service');
const User = require('../src/models/User');
const OfferHistory = require('../src/models/OfferHistory');
const Episode = require('../src/models/Episode');
const Drama = require('../src/models/Drama');
const { EpisodeLike } = require('../src/models/EpisodeSocial');
const { productsFor, receivePurchase } = require('../src/services/purchase.service');
const { returningViewer } = require('../src/services/offerHistory.service');
const { resumeDeletions } = require('../src/services/accountDeletion.service');
require('../test-support/analyticsDatabase').useAnalyticsDatabase();

// Simulate verified Google subjects without making network calls.
process.env.GOOGLE_WEB_CLIENT_ID = 'test.apps.googleusercontent.com';
test.mock.method(require('google-auth-library').OAuth2Client.prototype, 'verifyIdToken', async ({ idToken }) => {
  if (idToken === 'invalid') throw new Error('Rejected');
  return { getPayload: () => ({ email_verified: true, email: idToken, sub: 'subject-' + idToken }) };
});
const client = request(createApp({ authService: createAuthService() }));
const auth = '/api/v1/auth/';
const me = '/api/v1/me';

// Use the same installation flow as the mobile app.
async function guest(installationId) {
  const response = await client.post(auth + 'guest').send({ installationId }).expect(201);
  return 'Bearer ' + response.body.data.accessToken;
}

// Exchange a signed provider identity with a live guest session.
async function signup({ email }, guestToken) {
  const result = await client.post(auth + 'social').set('Authorization', guestToken || await guest(randomUUID()))
    .send({ provider: 'google', token: email }).expect(200);
  return result.body.data;
}

// Verify deletion, immediate denial, data removal and returning-member benefits.
test('deletion revokes sessions, removes personal records and blocks welcome offer resets', async () => {
  const installationId = randomUUID();
  const email = 'first.viewer+promo@gmail.com';
  const body = { providerToken: email, installationId, confirm: true };
  const visitor = await guest(installationId);
  await client.delete(me).send(body).expect(401);
  await client.delete(me).set('Authorization', visitor).send(body).expect(403);
  const session = await signup({ email }, visitor);
  const token = 'Bearer ' + session.accessToken;
  const userId = session.user.id;
  const initial = await User.findById(userId);
  assert.equal(initial.coins, 100);
  assert.ok(productsFor(initial).some(item => item.offer));
  const second = await signup({ email });
  const drama = await Drama.create({ title: 'Preview', status: 'published' });
  const episode = await Episode.create({ dramaId: drama.id, status: 'ready', episodeNumber: 1, hlsPath: 'a/master.m3u8' });
  const episodeId = episode.id;
  await EpisodeLike.create({ userId, episodeId });
  await client.delete(me).set('Authorization', token).send({ ...body, confirm: false }).expect(400);
  await client.delete(me).set('Authorization', token).send({ ...body, providerToken: 'other@example.com' }).expect(400);
  assert.equal(await OfferHistory.countDocuments(), 0);
  await client.delete(me).set('Authorization', token).send(body).expect(204);
  assert.equal(await User.findById(userId), null);
  assert.equal(await EpisodeLike.countDocuments({ userId }), 0);
  assert.equal(await require('../src/models/RefreshToken').countDocuments({ userId }), 0);
  await client.get(me).set('Authorization', token).expect(401);
  await client.get(me).set('Authorization', 'Bearer ' + second.accessToken).expect(401);
  await client.post(auth + 'refresh').send({ refreshToken: session.refreshToken }).expect(401);
  const history = await OfferHistory.find().lean();
  assert.equal(history.length, 3);
  for (const entry of history) {
    assert.deepEqual(Object.keys(entry), ['_id']);
    assert.match(entry._id, /^[a-f0-9]{64}$/);
  }
  const blocked = await guest(installationId);
  const profile = await client.get(me).set('Authorization', blocked).expect(200);
  assert.equal(profile.body.data.signupBonus, 0);
  const play = '/api/v1/episodes/' + episodeId + '/play';
  await client.get(play).set('Authorization', blocked).expect(200);
  const secondInstallation = randomUUID();
  const fresh = await guest(secondInstallation);
  await client.get(play).set('Authorization', fresh).expect(200);
  const repeat = await signup({ email: 'firstviewer@gmail.com' }, fresh);
  await client.get(play).set('Authorization', await guest(secondInstallation)).expect(200);
  const member = await User.findById(repeat.user.id);
  assert.equal(member.coins, 0);
  assert.equal(productsFor(member).some(item => item.offer), false);
  process.env.REVENUECAT_WEBHOOK_SECRET = 'test-only';
  await assert.rejects(receivePurchase('Bearer test-only', { type: 'NON_RENEWING_PURCHASE',
    product_id: 'mint_vip_weekly_welcome', store: 'PLAY_STORE', environment: 'PRODUCTION',
    app_user_id: member.id, purchased_at_ms: Date.now(), transaction_id: 'blocked' }), { statusCode: 409 });
});

// Restart cleanup should also cover Google and international phone identities.
test('interrupted cleanup can resume and remembers phone and Google identities', async () => {
  const phone = '+919876543210';
  const user = await User.create({ type: 'registered', phone, googleId: 'subject-return@example.com', deletionPending: true });
  await resumeDeletions();
  await resumeDeletions();
  assert.equal(await User.findById(user.id), null);
  assert.equal(await returningViewer({ googleId: 'subject-return@example.com' }), true);
  const session = await signup({ email: 'return@example.com' });
  assert.equal((await User.findById(session.user.id)).coins, 0);
});

// A guest can keep earned credits but cannot receive purchased coins or VIP.
test('guest store rejection and one additive registration bonus', async () => {
  const visitor = await guest(randomUUID());
  const profile = (await client.get(me).set('Authorization', visitor).expect(200)).body.data;
  assert.equal(profile.coins, 0);
  assert.equal(profile.signupBonus, 100);
  process.env.REVENUECAT_WEBHOOK_SECRET = 'test-only';
  for (const product of ['mint_coins_100', 'mint_vip_weekly']) {
    await assert.rejects(receivePurchase('Bearer test-only', {
      type: 'NON_RENEWING_PURCHASE', product_id: product, store: 'PLAY_STORE', environment: 'PRODUCTION',
      app_user_id: profile.id, purchased_at_ms: Date.now(), transaction_id: 'guest-' + product,
    }), { statusCode: 409 });
  }
  await User.updateOne({ _id: profile.id }, { $inc: { coins: 37 } });
  const email = 'guestbonus@example.com';
  const member = await signup({ email }, visitor);
  assert.equal(member.user.id, profile.id);
  await signup({ email });
  const account = await User.findById(profile.id);
  assert.equal(account.coins, 137);
  assert.ok(!account.vipUntil);
});
