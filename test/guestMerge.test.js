const assert = require('node:assert/strict');
const test = require('node:test');
const request = require('supertest');
const { Types } = require('mongoose');
const { createApp } = require('../src/app');
const { createAuthService } = require('../src/services/auth.service');
const { mergeGuest, resumeGuestMerges } = require('../src/services/guestMerge.service');
const User = require('../src/models/User');
const Favorite = require('../src/models/Favorite');
const History = require('../src/models/WatchHistory');
const EpisodeView = require('../src/models/EpisodeView');
const Quality = require('../src/models/SeriesQuality');
const Progress = require('../src/models/EpisodeProgress');
const { Claim, Invitation } = require('../src/models/RewardTask');
const { EpisodeLike, EpisodeShare } = require('../src/models/EpisodeSocial');
const { PushDevice } = require('../src/models/Release');
require('../test-support/analyticsDatabase').useAnalyticsDatabase();

// Simulate verified Google subjects without making network calls.
process.env.GOOGLE_WEB_CLIENT_ID = 'test.apps.googleusercontent.com';
test.mock.method(require('google-auth-library').OAuth2Client.prototype, 'verifyIdToken', async ({ idToken }) => {
  if (idToken === 'invalid') throw new Error('Rejected');
  return { getPayload: () => ({ email_verified: true, email: idToken, sub: 'subject-' + idToken }) };
});

const auth = createAuthService();
const client = request(createApp({ authService: auth }));

// Verify authenticated sign-in for both identifiers using isolated database fixtures.
for (const contact of [{ email: 'member@example.com' }, { phone: '+919900001234' }]) {
  test('guest transfer with ' + Object.keys(contact)[0], async () => {
    const email = contact.email || 'linked@example.com';
    const episodeId = new Types.ObjectId();
    const dramaId = new Types.ObjectId();
    const taskId = new Types.ObjectId();
    const member = await User.create({ ...contact, type: 'registered', displayName: 'Member',
      googleId: 'subject-' + email, coins: 50, sessionVersion: 1,
      startedEpisodes: [episodeId], social: { video: { count: 2, day: '2026-12-25' } } });
    const guest = (await client.post('/api/v1/auth/guest').send({}).expect(201)).body.data;
    const userId = guest.user.id;
    const header = 'Bearer ' + guest.accessToken;
    await User.updateOne({ _id: userId }, { $set: {
      coins: 27, displayName: 'Guest', completedTasks: [taskId], unlocks: [episodeId],
      startedEpisodes: [episodeId], completedEpisodes: [episodeId], openedReleases: [episodeId],
      feedbackRewardedAt: new Date(), checkinDay: 3, checkinDate: '2026-12-25',
      social: { video: { count: 3, day: '2026-12-25' } },
      adReceipts: [{ episodeId, transaction: 'ad' }],
    } });
    await Favorite.create({ userId, dramaId });
    await Favorite.create({ userId: member._id, dramaId, removedAt: new Date() });
    await History.create({ userId: member._id, dramaId, positionSeconds: 23, updatedAt: new Date(1) });
    await History.create({ userId, dramaId, lastEpisodeNumber: 9, positionSeconds: 4 });
    await EpisodeLike.create({ userId, episodeId });
    await EpisodeLike.create({ userId: member._id, episodeId });
    await EpisodeShare.create({ userId, episodeId, day: new Date() });
    await Progress.create({ userId, episodeId, playbackId: userId });
    await EpisodeView.create({ _id: userId + '/' + episodeId, userId, playbackId: userId });
    await Quality.create({ userId, dramaId, quality: '720p' });
    await Claim.create({ userId, taskId, status: 'approved' });
    await Invitation.create({ userId, taskId, day: '2026-12-25' });
    await PushDevice.create({ userId, token: userId });
    const path = '/api/v1/auth/social';
    await client.post(path).set('Authorization', header).send({ provider: 'google', token: 'invalid' }).expect(400);
    assert.equal((await User.findById(userId)).coins, 27);
    const result = await client.post(path).set('Authorization', header).send({ provider: 'google', token: email }).expect(200);
    assert.equal(result.body.data.user.id, member.id);
    assert.equal(await User.findById(userId), null);
    const account = await User.findById(member.id).select('+openedReleases');
    assert.equal(account.coins, 77);
    assert.equal(account.displayName, 'Member');
    assert.equal(account.social.video.count, 5);
    assert.equal(account.checkinDay, 3);
    assert.ok(account.feedbackRewardedAt);
    for (const key of ['startedEpisodes', 'completedEpisodes', 'unlocks', 'completedTasks', 'openedReleases', 'adReceipts']) {
      assert.equal(account[key].length, 1, key);
    }
    for (const model of [Favorite, History, EpisodeLike, EpisodeShare,
      Progress, Quality, Claim, Invitation, PushDevice, EpisodeView]) {
      assert.equal(await model.countDocuments({ userId }), 0, model.modelName);
      assert.equal(await model.countDocuments({ userId: member.id }), 1, model.modelName);
    }
    assert.equal((await History.findOne({ userId: member.id })).positionSeconds, 4);
    assert.ok(await Favorite.exists({ userId: member.id, removedAt: null }));
    assert.ok(await EpisodeView.exists({ _id: member.id + '/' + episodeId }));
    await client.get('/api/v1/me').set('Authorization', header).expect(401);
    await client.post('/api/v1/auth/refresh').send({ refreshToken: guest.refreshToken }).expect(401);
  });
}

// Replaying the recovery step cannot apply the same wallet twice.
test('interrupted transfer resumes after wallet commit', async () => {
  const email = 'resume@example.com';
  const member = await User.create({ type: 'registered', email, coins: 10,
    googleId: 'subject-' + email });
  const guest = await User.create({ type: 'guest', coins: 4 });
  await Favorite.create({ userId: guest.id, dramaId: new Types.ObjectId() });
  const original = PushDevice.updateMany;
  try {
    PushDevice.updateMany = async () => { throw new Error('Interrupted'); };
    await assert.rejects(mergeGuest(guest, member), /Interrupted/);
  } finally {
    PushDevice.updateMany = original;
  }
  assert.ok(await User.exists({ _id: guest.id, deletionPending: true }));
  await client.post('/api/v1/auth/social').set('Authorization', 'Bearer ' + (await auth.createGuest()).accessToken).send({ provider: 'google', token: email }).expect(200);
  assert.equal(await User.findById(guest.id), null);
  await resumeGuestMerges();
  assert.equal((await User.findById(member.id)).coins, 14);
  assert.equal(await Favorite.countDocuments({ userId: member.id }), 1);
  assert.equal(await User.findById(guest.id), null);
});

// Accounts created before ad receipts were introduced must still merge both ways.
test('legacy guest and member without receipt arrays retain rewards and profile data', async () => {
  const email = 'legacy@example.com';
  const phone = '+919900001235';
  const member = await User.create({ type: 'registered', phone, coins: 19,
    googleId: 'subject-' + email });
  const guest = (await client.post('/api/v1/auth/guest').send({}).expect(201)).body.data;
  await User.updateOne({ _id: guest.user.id }, { coins: 7, displayName: 'Returning viewer' });
  await User.updateMany({ _id: { $in: [member.id, guest.user.id] } }, { $unset: { adReceipts: 1 } });
  const login = await client.post('/api/v1/auth/social')
    .set('Authorization', 'Bearer ' + guest.accessToken).send({ provider: 'google', token: email }).expect(200);
  assert.equal(login.body.data.user.id, member.id);
  const account = await User.findById(member.id);
  assert.equal(account.coins, 26);
  assert.equal(account.displayName, 'Returning viewer');
  assert.equal(await User.findById(guest.user.id), null);
});
