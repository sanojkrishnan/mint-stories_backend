const { test } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const app = require('../src/app');
const { createAdminToken } = require('../src/services/token.service');
const AdminUser = require('../src/models/AdminUser');
const User = require('../src/models/User');
const Drama = require('../src/models/Drama');
const Episode = require('../src/models/Episode');
require('../test-support/analyticsDatabase').useAnalyticsDatabase();

const path = '/api/v1/admin/analytics/earnings';
const dates = { from: '2025-01-01', to: '2025-01-03' };

// Issue a token for each persisted administrative role.
async function auth(role) {
  const admin = await AdminUser.create({ role, email: role + '@example.com', passwordHash: 'unused' });
  return 'Bearer ' + createAdminToken(admin);
}

test('earnings are private, range bounded and distinguish missing ads from zero', async () => {
  const editor = await auth('editor');
  const token = await auth('super_admin');
  const ads = path + '/ads';
  await request(app).get(path).expect(401);
  await request(app).get(path).set('Authorization', editor).expect(403);
  await request(app).put(ads).set('Authorization', editor).expect(403);
  await request(app).get(path).set('Authorization', token).query({ ...dates, from: '2022-01-01' }).expect(400);
  const drama = await Drama.create({ title: 'Series' });
  const first = await Episode.create({ dramaId: drama.id, episodeNumber: 1 });
  const second = await Episode.create({ dramaId: drama.id, episodeNumber: 2 });
  await Episode.create({ dramaId: drama.id, episodeNumber: 3 });
  // Replace a single daily total.
  async function save(episodeId, amountMinor, day = dates.from, status = 200) {
    await request(app).put(ads).set('Authorization', token).send({ day, episodeId, amountMinor, impressions: 10 }).expect(status);
  }
  await save(first.id, 111);
  await save(first.id, 234);
  await save(second.id, 0);
  await save(second.id, 999, dates.to);
  await save(null, 45);
  await save(null, 12, '2025-02-30', 400);
  const series = await request(app).get(ads).query(dates).set('Authorization', token).expect(200);
  assert.equal(series.body.data.items[0].amountMinor, 234);
  const episodes = await request(app).get(ads).query({ ...dates, dramaId: drama.id }).set('Authorization', token).expect(200);
  assert.deepEqual(episodes.body.data.items.map(row => row.amountMinor), [234, 0, null]);
  const report = await request(app).get(path).query(dates).set('Authorization', token).expect(200);
  assert.match(report.headers['cache-control'], /no-store/);
  assert.equal(report.body.data.ads.reduce((sum, ad) => sum + ad.amountMinor, 0), 279);
  assert.equal(report.body.data.buyers, null);
});

test('production receipts count distinct buyers, retries, unpriced sales and currencies correctly', async () => {
  const admin = await AdminUser.create({ role: 'super_admin', email: 'sales@example.com', passwordHash: 'unused' });
  const token = 'Bearer ' + createAdminToken(admin);
  process.env.REVENUECAT_WEBHOOK_SECRET = 'test-only';
  const user = await User.create({ type: 'registered' });
  const event = { type: 'NON_RENEWING_PURCHASE', store: 'PLAY_STORE', environment: 'PRODUCTION',
    app_user_id: user.id, purchased_at_ms: Date.parse(dates.from), transaction_id: 'one',
    product_id: 'mint_coins_100', price_in_purchased_currency: 99.99, currency: 'INR' };
  // Simulate authenticated delivery, including a repeated receipt.
  async function send(fields) {
    await request(app).post('/api/v1/rewards/purchases').set('Authorization', 'Bearer test-only')
      .send({ event: { ...event, ...fields } }).expect(200);
  }
  await send({});
  await send({});
  await send({ transaction_id: 'two', product_id: 'mint_vip_weekly', currency: 'USD' });
  await send({ transaction_id: 'three', currency: undefined });
  await send({ transaction_id: 'four', environment: 'SANDBOX' });
  const second = await User.create({ type: 'registered' });
  await send({ transaction_id: 'five', app_user_id: second.id, product_id: 'mint_vip_weekly', currency: 'USD' });
  await send({ transaction_id: 'six', purchased_at_ms: Date.parse(dates.to) });
  const report = await request(app).get(path).query(dates).set('Authorization', token).expect(200);
  const { buyers, sales } = report.body.data;
  assert.equal(buyers.total, 2);
  assert.equal(buyers.vip, 2);
  assert.equal(buyers.coins, 1);
  assert.equal(sales.length, 3);
  assert.equal(sales.find(row => row._id.currency === 'INR').amountMinor, 9999);
  assert.equal(sales.reduce((sum, row) => sum + row.orders, 0), 4);
});
