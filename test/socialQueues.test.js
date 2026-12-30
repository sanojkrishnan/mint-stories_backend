const { adminHeaders } = require('../test-support/adminSession');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const request = require('supertest');
const { createApp } = require('../src/app');
const User = require('../src/models/User');
const Drama = require('../src/models/Drama');
const Admin = require('../src/models/AdminUser');
const { createAccessToken } = require('../src/services/token.service');
const { initializeSearch } = require('../src/services/catalogueSearch.service');
const { createCatalogueService } = require('../src/services/catalogue.service');
require('../test-support/analyticsDatabase').useAnalyticsDatabase();

// Exercise the two queues through their real admin and viewer routes.
test('social queues enforce order, separate limits, atomic payout and pricing', async () => {
  const client = request(createApp());
  const user = await User.create({ type: 'registered', email: 'viewer@example.com' });
  const admin = await Admin.create({ role: 'super_admin', email: 'admin@example.com', passwordHash: 'unused' });
  const owner = adminHeaders(admin);
  const auth = 'Bearer ' + createAccessToken(user);
  const wallet = '/api/v1/rewards';
  const dashboard = '/api/v1/admin/rewards';
  // Fetch current settings or wallet.
  async function read(path = wallet) {
    return (await client.get(path).set(path === wallet ? { Authorization: auth } : owner).expect(200)).body.data;
  }
  // Submit a batch of links.
  function save(queue, urls, limit = 8) {
    return client.post(dashboard + '/queue').set(owner).send({ queue, urls, coins: 4, limit });
  }
  // Report the launch of one specific link.
  function launch(taskId, queue = 'video') {
    return client.post(wallet + '/claim').set('Authorization', auth).send({ taskId, queue, opened: true });
  }
  const initial = await read(dashboard);
  assert.deepEqual(initial.video, { coins: 4, limit: 10 });
  assert.deepEqual(initial.follow, initial.video);
  await save('follow', ['https://vm.tiktok.com/abc']).expect(400);
  const videos = ['https://youtu.be/one', 'https://instagram.com/reel/two', 'https://facebook.com/three'];
  await save('video', videos, 2).expect(200);
  await save('follow', ['https://youtube.com/@one', 'https://instagram.com/two']).expect(200);
  const links = (await read(dashboard)).links.filter(link => link.queue === 'video');
  assert.deepEqual(links.map(link => link.url), videos);
  const first = await read();
  assert.equal(first.tasks.length, 2);
  await launch(links[1]._id).expect(409);
  const responses = await Promise.all([launch(links[0]._id), launch(links[0]._id)]);
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 409]);
  await launch(links[1]._id).expect(409);
  await launch(first.tasks[1]._id, 'follow').expect(200);
  const waiting = await read();
  assert.equal(waiting.coins, 0);
  for (const reward of waiting.pendingRewards) {
    await client.post(wallet + '/collect').set('Authorization', auth).send({ rewardId: reward._id }).expect(200);
  }
  assert.equal((await read()).coins, 8);
  assert.equal(waiting.tasks.length, 0);
  assert.equal(waiting.waits.length, 2);
  assert.ok(waiting.waits[0].available - waiting.serverTime > 110000);
  await User.updateOne({ _id: user.id }, { $set: { 'social.video.next': new Date(0) } });
  await launch(links[1]._id).expect(200);
  await User.updateOne({ _id: user.id }, { $set: { 'social.video.next': new Date(0) } });
  await User.updateOne({ _id: user.id }, { $set: { 'social.video.count': 10 } });
  await launch(links[2]._id).expect(409);
  await User.updateOne({ _id: user.id }, { $set: { 'social.video.day': '2000-01-01' } });
  await launch(links[0]._id).expect(200);
  const prices = Object.fromEntries(initial.products.map(item => [item.id, item.price + 1]));
  await client.post(dashboard + '/prices').set(owner).send(prices).expect(200);
  const current = await read();
  assert.equal(current.products[0].price, 101);
  assert.equal(current.products[2].offer.price, 400);
  assert.equal(current.products[2].price, 601);
});

// Preserve literal mid-title and tag matches across migration and edits.
test('search indexes backfill legacy rows and update on edits', async () => {
  await Drama.init();
  const { insertedId } = await Drama.collection.insertOne({ title: 'First Night', tags: ['myStory'], status: 'published' });
  await initializeSearch();
  const service = createCatalogueService();
  assert.equal((await service.searchDramas({ q: 'st NI' })).total, 1);
  assert.equal((await service.searchDramas({ q: 'STO' })).total, 1);
  await Drama.findByIdAndUpdate(insertedId, { $set: { title: 'Star.*Light' } });
  assert.equal((await service.searchDramas({ q: 'st NI' })).total, 0);
  assert.equal((await service.searchDramas({ q: '.*' })).total, 1);
  const category = new (require('mongoose').Types.ObjectId)();
  await Drama.insertMany(Array.from({ length: 200 }, (_, index) => ({
    title: 'Unrelated ' + index, tags: ['fiction'], status: 'published',
    categoryIds: index === 0 ? [category] : [],
  })));
  const { searchConditions } = require('../src/services/catalogueSearch.service');
  for (const condition of [{ categoryIds: category }, { $or: searchConditions(Drama, 'star', /star/i) }]) {
    const plan = await Drama.find({ status: 'published', ...condition }).sort({ latestReleaseAt: -1, _id: -1 })
      .limit(20).explain('executionStats');
    assert.equal(plan.executionStats.nReturned, 1);
    assert.ok(plan.executionStats.totalDocsExamined < 5, JSON.stringify(plan.queryPlanner.winningPlan));
  }
  const indexes = await Drama.listIndexes();
  for (const key of ['categoryIds', 'titleKeys', 'tagKeys']) assert.ok(indexes.some(index => index.key[key]));
});
