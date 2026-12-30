const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const express = require('express');
const request = require('supertest');
const { createLog, requestLogger, prune } = require('../src/services/activityLog.service');
const { ApiError, globalErrorHandler } = require('../src/middleware/errorHandler');

// Isolate file tests from developer logs.
test('daily files retain seven UTC dates and preserve unrelated files', async t => {
  const folder = await fs.mkdtemp(path.join(__dirname, 'logs-'));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  const write = createLog(folder);
  await Promise.all(Array.from({ length: 9 }, (_, day) =>
    write('test', {}, new Date(Date.UTC(2026, 0, day + 1)))));
  await fs.writeFile(path.join(folder, 'notes.log'), 'keep');
  await prune(folder, Date.UTC(2026, 0, 9));
  const files = await fs.readdir(folder);
  assert.equal(files.length, 8);
  assert.ok(files.includes('notes.log'));
  assert.ok(files.includes('backend-2026-01-03.log'));
  assert.ok(!files.includes('backend-2026-01-02.log'));
  await Promise.all(Array.from({ length: 20 }, () => write('test', {}, new Date('2026-01-09'))));
  const lines = await fs.readFile(path.join(folder, 'backend-2026-01-09.log'), 'utf8');
  assert.equal(lines.trim().split('\n').map(line => JSON.parse(line)).length, 21);
});

// Ensure request details never escape into the structured event.
test('request events contain route templates and safe error codes only', async () => {
  const app = express();
  const rows = [];
  app.use(requestLogger((event, row) => rows.push({ event, ...row })));
  app.use(express.json());
  app.post('/test/:id', () => { throw new ApiError('private-message', 403, 'DENIED'); });
  app.use(globalErrorHandler);
  const response = await request(app).post('/test/private-id?key=private-query')
    .set('Authorization', 'Bearer private-token').set('Cookie', 'session=private-cookie')
    .send({ text: 'private-body' }).expect(403);
  await request(app).get('/private-unknown').expect(404);
  assert.equal(rows[0].requestId, response.headers['x-request-id']);
  assert.equal(rows[0].route, '/test/:id');
  assert.equal(rows[0].code, 'DENIED');
  assert.equal(rows[1].route, '[unmatched]');
  assert.doesNotMatch(JSON.stringify(rows), /private-/);
});
