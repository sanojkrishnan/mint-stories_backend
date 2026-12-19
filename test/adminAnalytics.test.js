const { before, test } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const app = require('../src/app');
const { useAnalyticsDatabase } = require('../test-support/analyticsDatabase');
const { createAdminToken, createAccessToken } = require('../src/services/token.service');
const SeriesRevenue = require('../src/models/SeriesRevenue');
const DailyStats = require('../src/models/DailyStats');
const AdminUser = require('../src/models/AdminUser');
const Drama = require('../src/models/Drama');
const Episode = require('../src/models/Episode');
const Category = require('../src/models/Category');

useAnalyticsDatabase();
const base = '/api/v1/admin/analytics/';
const dates = { from: '2026-01-01', to: '2026-01-03' };
let token;
let dramaPath;

// Seed two included days and one excluded day with a known funnel.
before(async () => {
  const admin = await AdminUser.create({ role: 'editor', email: 'test@example.org', passwordHash: 'unused' });
  token = 'Bearer ' + createAdminToken(admin);
  const drama = await Drama.create({ title: 'Series' });
  const category = await Category.create({ name: 'Mystery', slug: 'mystery', sortOrder: 1 });
  const dramaId = drama._id;
  dramaPath = 'dramas/' + dramaId + '/';
  const first = await Episode.create({ dramaId, episodeNumber: 1, status: 'ready' });
  const second = await Episode.create({ dramaId, episodeNumber: 2, status: 'ready' });
  const counts = { starts: 4, views: 4, viewers: 2, completions: 2, watchSeconds: 80 };
  for (const day of ['2026-01-01', '2026-01-02', '2026-01-03']) {
    await DailyStats.create({
      day, ...counts, refreshedAt: day,
      dramas: [{ ...counts, scopeId: dramaId }],
      categories: [{ ...counts, scopeId: category._id }],
      episodes: [
        { ...counts, dramaId, scopeId: first._id, views: 3, reached: 2 },
        { ...counts, dramaId, scopeId: second._id, views: 1, viewers: 1, reached: 1 },
      ],
    });
  }
});

// Fetch a report through the public HTTP interface.
async function report(path, query = dates) {
  const response = await request(app).get(base + path).set('Authorization', token).query(query).expect(200);
  return response.body.data;
}

// Ensure none of the routes accept user credentials or invalid dates.
test('admin reports require admin authentication and calendar dates', async () => {
  const user = 'Bearer ' + createAccessToken({ _id: '123' });
  for (const path of ['overview', 'daily-active-users', 'categories', 'dramas',
    dramaPath + 'summary', dramaPath + 'episodes', dramaPath + 'funnel']) {
    await request(app).get(base + path).expect(401);
    await request(app).get(base + path).set('Authorization', user).expect(401);
    await request(app).get(base + path).set('Authorization', token)
      .query({ from: '2026-02-30', to: '2026-03-07' }).expect(400);
  }
});

// Check series isolation and distinguish missing days from zero activity.
test('series summary reports unclassified historic viewer-days and unavailable revenue', async () => {
  const summary = await report(dramaPath + 'summary');
  assert.equal(summary.views, 8);
  assert.equal(summary.daily[0].uniqueViewers, 2);
  assert.equal(summary.freeViewerDays, 0);
  assert.equal(summary.unknownViewerDays, 4);
  assert.equal(summary.paidViewerDays, 0);
  assert.equal(summary.revenue, null);
  const other = await Drama.create({ title: 'Other' });
  const empty = await report('dramas/' + other.id + '/summary');
  assert.equal(empty.views, 0);
  assert.equal(empty.daily.length, 2);
  const missing = await report(dramaPath + 'summary', { from: '2025-01-01', to: '2025-01-02' });
  assert.equal(missing.freeViewerDays, null);
  assert.equal(missing.missingDays.length, 1);
});

// Never merge currencies, include unverified amounts or disclose revenue to editors.
test('series revenue is limited to verified daily settlements for super admins', async () => {
  const admin = await AdminUser.create({ role: 'super_admin', email: 'owner@example.org', passwordHash: 'unused' });
  const dramaId = dramaPath.split('/')[1];
  const baseRow = { dramaId, day: dates.from, verifiedAt: dates.to, freeMinor: 25, paidMinor: 100 };
  await SeriesRevenue.create([
    { ...baseRow, currency: 'INR' },
    { ...baseRow, currency: 'INR', day: '2026-01-02', paidMinor: -10 },
    { ...baseRow, currency: 'USD' },
    { ...baseRow, currency: 'EUR', verifiedAt: null },
    { ...baseRow, currency: 'USD', day: dates.to },
  ]);
  const result = await request(app).get(base + dramaPath + 'summary')
    .set('Authorization', 'Bearer ' + createAdminToken(admin)).query(dates).expect(200);
  const revenue = result.body.data.revenue;
  assert.equal(revenue.length, 2);
  // Locate the two-day settlement.
  const rupees = revenue.find(row => row.currency === 'INR');
  assert.deepEqual(rupees, { currency: 'INR', days: 2, totalMinor: 140, freeMinor: 50, paidMinor: 90 });
  assert.equal((await report(dramaPath + 'summary')).revenue, null);
});

// Verify range totals and explicit gaps.
test('GET overview excludes the end date', async () => {
  const result = await report('overview', { ...dates, from: '2025-12-31' });
  assert.equal(result.views, 8);
  assert.equal(result.viewerDays, 4);
  assert.equal(result.completionRate, 0.5);
  assert.equal(result.missingDays.length, 1);
});

// Verify daily distinct counts.
test('GET daily-active-users returns UTC days', async () => {
  const result = await report('daily-active-users');
  assert.equal(result.daily.length, 2);
  assert.equal(result.daily[0].uniqueViewers, 2);
});

// Verify catalogue names and scope totals for both rankings.
for (const [scope, name] of [['dramas', 'Series'], ['categories', 'Mystery']]) {
  // Check that daily uniques remain distinct from the sum over days.
  test('GET ' + scope + ' returns ranked views and daily viewers', async () => {
    const result = await report(scope);
    assert.equal(result.items[0].name, name);
    assert.equal(result.items[0].views, 8);
    assert.equal(result.items[0].daily[0].uniqueViewers, 2);
  });
}

// Verify per-episode results.
test('GET drama episodes orders by episode number', async () => {
  const result = await report(dramaPath + 'episodes');
  assert.equal(result.items[0].views, 6);
  assert.equal(result.items[1].daily[0].uniqueViewers, 1);
});

// Verify that pagination preserves the previous step as denominator.
test('GET drama funnel measures consecutive audience losses', async () => {
  const result = await report(dramaPath + 'funnel', { ...dates, page: 2, limit: 1 });
  assert.equal(result.total, 2);
  assert.equal(result.items[0].dropped, 2);
  assert.equal(result.items[0].dropOffRate, 0.5);
});
