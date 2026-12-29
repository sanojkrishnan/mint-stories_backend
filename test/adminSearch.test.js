const assert = require('node:assert/strict');
const { test } = require('node:test');
const request = require('supertest');
const app = require('../src/app');
const Admin = require('../src/models/AdminUser');
const Category = require('../src/models/Category');
const Drama = require('../src/models/Drama');
const { Task } = require('../src/models/RewardTask');
const { Link } = require('../src/models/RewardSettings');
const { adminSearch, initializeSearch } = require('../src/services/catalogueSearch.service');
const { installRewards } = require('../src/services/builtinRewards.service');
const { adminHeaders } = require('../test-support/adminSession');
require('../test-support/analyticsDatabase').useAnalyticsDatabase();

// Verify actual index selection on selective searches, including the admin sort order.
async function checkPlan(model, sort, extra = {}) {
  const plan = await model.find({ ...extra, ...adminSearch(model, 'rare') }).sort(sort).explain('executionStats');
  assert.equal(plan.executionStats.nReturned, 1);
  assert.ok(plan.executionStats.totalDocsExamined < 5, JSON.stringify(plan.queryPlanner.winningPlan));
}

// Cover previous records, partial edits, queue inserts and literal search terms.
test('admin searches use indexed candidates and return only matching public fields', async () => {
  const admin = await Admin.create({ role: 'super_admin', email: 'search@example.com', passwordHash: 'unused' });
  const headers = adminHeaders(admin);
  const categories = '/api/v1/admin/categories';
  const rewards = '/api/v1/admin/rewards';
  const { insertedId } = await Category.collection.insertOne({ name: 'My Rare.* Story', slug: 'night-time', sortOrder: 2 });
  await Task.collection.insertOne({ title: 'A rare task', coins: 8, kind: 'ad', active: true });
  await Link.collection.insertOne({ queue: 'follow', url: 'https://example.com/legacy', active: true });
  await Drama.create({ title: 'Draft', tags: ['rare'] });
  await initializeSearch();
  await installRewards();
  await Category.findOneAndUpdate({ slug: 'preview-seed' },
    { $setOnInsert: { name: 'Sample', sortOrder: 5 } }, { upsert: true });
  const rows = Array.from({ length: 100 }, (_, index) => 'other-' + index);
  await Category.insertMany(rows.map(name => ({ name, slug: name, sortOrder: 1 })));
  await Drama.insertMany(rows.map(title => ({ title, tags: ['test'] })));
  await Task.insertMany(rows.map(title => ({ title, kind: 'manual', coins: 5, url: 'https://example.com/' + title })));
  await request(app).post(rewards + '/queue').set(headers).send({
    queue: 'video', coins: 4, limit: 8, urls: [...rows, 'rare'].map(name => 'https://example.com/' + name),
  }).expect(200);

  // Read through the same authenticated endpoints as the two admin screens.
  async function search(path, q, page = {}) {
    const result = await request(app).get(path).set(headers).query({ q, ...page }).expect(200);
    assert.doesNotMatch(result.text, /"(name|slug|title|tag|url)Keys"/);
    return result.body.data;
  }

  assert.equal((await search(categories, 'RE.*')).total, 1);
  assert.equal((await search(categories, 'view-seed')).total, 1);
  assert.equal((await search(categories, 'other', { page: 2, limit: 20 })).items.length, 20);
  assert.equal((await search(rewards, 'LEGACY')).links.length, 1);
  assert.equal((await search(rewards, 'telegram')).tasks.length, 1);
  assert.equal((await search(rewards, 'example.com/other-99')).tasks.length, 1);
  assert.equal((await search(rewards, 'RARE')).links.length, 1);
  assert.equal((await search('/api/v1/admin/dramas', 'rare')).total, 1);
  await checkPlan(Category, { sortOrder: 1, name: 1, _id: 1 });
  await checkPlan(Drama, { createdAt: -1, _id: -1 });
  await checkPlan(Task, { _id: 1 });
  await checkPlan(Link, { _id: 1 }, { active: true });
  await Category.findByIdAndUpdate(insertedId, { $set: { name: 'Changed' } });
  assert.equal((await search(categories, 'RARE')).total, 0);
  assert.equal((await search(categories, 'ange')).total, 1);
  assert.equal((await search(categories, 'ght-t')).total, 1);
  for (const path of [categories, rewards]) {
    await request(app).get(path).set(headers).query({ q: 'a'.repeat(201) }).expect(400);
  }
});
