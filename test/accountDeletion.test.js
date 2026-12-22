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
const { EpisodeLike, EpisodeComment } = require('../src/models/EpisodeSocial');
const { productsFor, receivePurchase } = require('../src/services/purchase.service');
const { returningViewer } = require('../src/services/offerHistory.service');
const { resumeDeletions } = require('../src/services/accountDeletion.service');
require('../test-support/analyticsDatabase').useAnalyticsDatabase();

const messages = new Map();
const authService = createAuthService({ email: {
  // Capture the challenge only inside this test process.
  async sendOtp(contact, code) { messages.set(contact, code); },
} });
const client = request(createApp({ authService }));
const password = 'test password for deletion';
const auth = '/api/v1/auth/';
const me = '/api/v1/me';

// Use the same installation flow as the mobile app.
async function guest(installationId) {
  const response = await client.post(auth + 'guest').send({ installationId }).expect(201);
  return 'Bearer ' + response.body.data.accessToken;
}

// Sign up through real validation and one-time code consumption.
async function signup(contact, guestToken) {
  await client.post(auth + 'otp/request').send(contact).expect(202);
  const signup = client.post(auth + 'otp/verify');
  if (guestToken) signup.set('Authorization', guestToken);
  const result = await signup.send({ ...contact, code: messages.get(contact.email || contact.phone), password }).expect(200);
  return result.body.data;
}

// Verify deletion, immediate denial, data removal and returning-member benefits.
test('deletion revokes sessions, removes personal records and blocks welcome offer resets', async () => {
  const installationId = randomUUID();
  const email = 'first.viewer+promo@gmail.com';
  const body = { currentPassword: password, installationId, confirm: true };
  const visitor = await guest(installationId);
  await client.delete(me).send(body).expect(401);
  await client.delete(me).set('Authorization', visitor).send(body).expect(403);
  const session = await signup({ email }, visitor);
  const token = 'Bearer ' + session.accessToken;
  const userId = session.user.id;
  const initial = await User.findById(userId);
  assert.equal(initial.coins, 100);
  assert.ok(productsFor(initial).some(item => item.offer));
  const second = await client.post(auth + 'password/login').send({ email, password }).expect(200);
  const drama = await Drama.create({ title: 'Preview', status: 'published' });
  const episode = await Episode.create({ dramaId: drama.id, status: 'ready', episodeNumber: 1, hlsPath: 'a/master.m3u8' });
  const episodeId = episode.id;
  await EpisodeLike.create({ userId, episodeId });
  await EpisodeComment.create({ userId, episodeId, text: 'Private draft' });
  await client.post(auth + 'password/request').send({ email }).expect(202);
  await client.delete(me).set('Authorization', token).send({ ...body, confirm: false }).expect(400);
  await client.delete(me).set('Authorization', token).send({ ...body, currentPassword: 'wrong' }).expect(400);
  assert.equal(await OfferHistory.countDocuments(), 0);
  await client.delete(me).set('Authorization', token).send(body).expect(204);
  assert.equal(await User.findById(userId), null);
  assert.equal(await EpisodeLike.countDocuments({ userId }), 0);
  assert.equal(await EpisodeComment.countDocuments({ userId }), 0);
  assert.equal(await require('../src/models/OtpCode').countDocuments({ email: 'password:' + email }), 0);
  assert.equal(await require('../src/models/RefreshToken').countDocuments({ userId }), 0);
  await client.get(me).set('Authorization', token).expect(401);
  await client.get(me).set('Authorization', 'Bearer ' + second.body.data.accessToken).expect(401);
  await client.post(auth + 'refresh').send({ refreshToken: session.refreshToken }).expect(401);
  await client.post(auth + 'password/login').send({ email, password }).expect(401);
  const history = await OfferHistory.find().lean();
  assert.equal(history.length, 2);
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
  const user = await User.create({ type: 'registered', phone, googleId: 'verified-id', deletionPending: true });
  await resumeDeletions();
  await resumeDeletions();
  assert.equal(await User.findById(user.id), null);
  assert.equal(await returningViewer({ googleId: 'verified-id' }), true);
  const session = await signup({ phone });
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
  await client.post(auth + 'password/login').send({ email, password }).expect(200);
  const account = await User.findById(profile.id);
  assert.equal(account.coins, 137);
  assert.ok(!account.vipUntil);
});
