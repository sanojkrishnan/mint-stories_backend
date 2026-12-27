const assert = require('node:assert/strict');
const test = require('node:test');
const express = require('express');
const request = require('supertest');
const { environment } = require('../src/config/env');

// Exercise the production cookie serializer in this isolated test process.
test('production admin cookies are host-only, HTTPS-only and cleared with matching scope', async () => {
  const previous = environment.nodeEnv;
  environment.nodeEnv = 'production';
  const { setAdminCookie, clearAdminCookie } = require('../src/middleware/adminCookie');
  environment.nodeEnv = previous;
  const app = express();
  const deadline = Date.UTC(2032, 0, 1);
  app.post('/session', (_request, response) => {
    setAdminCookie(response, 'test-value', deadline);
    response.sendStatus(204);
  });
  app.delete('/session', (_request, response) => {
    clearAdminCookie(response);
    response.sendStatus(204);
  });
  const login = await request(app).post('/session').expect(204);
  const logout = await request(app).delete('/session').expect(204);
  for (const result of [login, logout]) {
    const header = result.headers['set-cookie'][0];
    assert.match(header, /^__Host-mint-admin=/);
    assert.doesNotMatch(header, /Domain=/i);
    for (const flag of ['HttpOnly', 'SameSite=Strict', 'Secure', 'Path=/']) {
      assert.ok(header.split('; ').includes(flag), flag);
    }
  }
  assert.ok(login.headers['set-cookie'][0].includes(new Date(deadline).toUTCString()));
  assert.match(logout.headers['set-cookie'][0], /Expires=Thu, 01 Jan 1970/);
});
