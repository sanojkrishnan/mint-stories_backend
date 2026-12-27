const { adminHeaders } = require('../test-support/adminSession');
﻿const assert = require('node:assert/strict');
const { test } = require('node:test');
const request = require('supertest');
const { Types } = require('mongoose');
const app = require('../src/app');
const { useAnalyticsDatabase } = require('../test-support/analyticsDatabase');
const User = require('../src/models/User');
const Favorite = require('../src/models/Favorite');
const { createAccessToken } = require('../src/services/token.service');
const AdminUser = require('../src/models/AdminUser');
const Drama = require('../src/models/Drama');
const Episode = require('../src/models/Episode');
const WatchHistory = require('../src/models/WatchHistory');

useAnalyticsDatabase();

// Ensure page boundaries respect filters, literal search, ordering and publication.
test('admin windows and Home trending continue without repeating titles', async () => {
  const admin = await AdminUser.create({ role: 'editor', email: 'pages@example.org', passwordHash: 'unused' });
  const token = adminHeaders(admin);
  const first = await Drama.create({ title: 'One+', status: 'published' });
  const second = await Drama.create({ title: 'Two', tags: ['one+'], status: 'published' });
  await Drama.create({ title: 'One+', status: 'hidden' });
  await Drama.create({ title: 'One', status: 'published' });

  // Request one record per page to expose sorting and count mistakes.
  function getAdminPage(resource, query) {
    return request(app).get('/api/v1/admin/' + resource).set(token).query({ limit: 1, ...query });
  }

  const filters = { q: 'ONE+', status: 'published' };
  const start = await getAdminPage('dramas', filters).expect(200);
  const end = await getAdminPage('dramas', { ...filters, page: 2 }).expect(200);
  assert.equal(start.body.data.total, 2);
  assert.notEqual(start.body.data.items[0]._id, end.body.data.items[0]._id);
  await getAdminPage('episodes', { dramaId: 'bad' }).expect(400);
  const [one, , two] = await Episode.create([
    { dramaId: first._id, episodeNumber: 9, status: 'ready' },
    { dramaId: first._id, episodeNumber: 2 },
    { dramaId: second._id, episodeNumber: 20, status: 'ready' },
  ]);
  const latest = await getAdminPage('episodes', { dramaId: first.id, order: 'desc' }).expect(200);
  assert.equal(latest.body.data.total, 2);
  assert.equal(latest.body.data.items[0].episodeNumber, 9);

  const { EpisodeLike } = require('../src/models/EpisodeSocial');
  for (const episode of [one, one, two]) {
    await EpisodeLike.create({ userId: new Types.ObjectId(), episodeId: episode._id });
  }
  const path = '/api/v1/home/trending?limit=1&page=';
  const top = await request(app).get(path + '1').expect(200);
  const last = await request(app).get(path + '2').expect(200);
  assert.equal(top.body.data.items[0]._id, first.id);
  assert.equal(top.body.data.hasMore, true);
  assert.equal(last.body.data.items[0]._id, second.id);
  assert.equal(last.body.data.hasMore, false);
  await request(app).get(path + '0').expect(400);
});

// Preserve gaps across number windows and isolate direct library lookups by account.
test('episode jumps and library filters resolve only the selected series', async () => {
  const drama = await Drama.create({ title: 'Long series', status: 'published' });
  for (const episodeNumber of [1, 20, 22, 40, 41]) {
    await Episode.create({ dramaId: drama.id, episodeNumber, status: 'ready' });
  }
  await Episode.create({ dramaId: drama.id, episodeNumber: 21, status: 'hidden' });
  const path = '/api/v1/dramas/' + drama.id + '/episodes';
  const first = await request(app).get(path + '?limit=2').expect(200);
  assert.equal(first.body.data.lastNumber, 41);
  const page = await request(app).get(path + '?fromNumber=21&limit=20').expect(200);
  // Check the inclusive lower and exclusive upper bounds.
  assert.deepEqual(page.body.data.items.map(item => item.episodeNumber), [22, 40]);
  await request(app).get(path + '?fromNumber=0').expect(400);
  const viewer = await User.create({ type: 'guest' });
  const token = 'Bearer ' + createAccessToken(viewer);
  for (const model of [WatchHistory, Favorite]) {
    await model.create([
      { userId: viewer.id, dramaId: drama.id },
      { userId: viewer.id, dramaId: new Types.ObjectId() },
      { userId: new Types.ObjectId(), dramaId: drama.id },
    ]);
  }
  for (const segment of ['favorites', 'history']) {
    const url = '/api/v1/me/' + segment + '?dramaId=';
    const result = await request(app).get(url + drama.id).set('Authorization', token).expect(200);
    assert.equal(result.body.data.total, 1);
    assert.equal(result.body.data.items[0].dramaId, drama.id);
    await request(app).get(url + 'bad').set('Authorization', token).expect(400);
  }
});
