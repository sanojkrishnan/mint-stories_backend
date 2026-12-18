const test = require('node:test');
const assert = require('node:assert/strict');
const { generateKeyPairSync, sign } = require('node:crypto');
const verifyAd = require('../src/services/adVerification.service');

// Exercise signature verification offline with a temporary provider key.
test('signed receipts bind the viewer, task and allowed ad unit', async context => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pem = publicKey.export({ type: 'spki', format: 'pem' });
  const previous = process.env.ADMOB_UNIT_ID;
  process.env.ADMOB_UNIT_ID = 'publisher/123';
  // Restore the process configuration for subsequent tests.
  context.after(() => {
    if (previous === undefined) delete process.env.ADMOB_UNIT_ID;
    else process.env.ADMOB_UNIT_ID = previous;
  });
  context.mock.method(global, 'fetch', async () => Response.json({ keys: [{ keyId: 7, pem }] }));
  const userId = 'a'.repeat(24);
  const id = 'b'.repeat(24);
  const data = 'ad_unit=123&custom_data=task%3A' + id + '&transaction_id=receipt&user_id=' + userId;
  const signature = sign('sha256', Buffer.from(data), privateKey).toString('base64url');
  const url = '/rewards/verify?' + data + '&signature=' + signature + '&key_id=7';
  assert.deepEqual(await verifyAd(url), { userId, kind: 'task', id, transaction: 'receipt' });
  await assert.rejects(verifyAd(url.replace(userId, id)), { code: 'INVALID_REWARD' });
  await assert.rejects(verifyAd(url.replace('task', 'episode')), { code: 'INVALID_REWARD' });
  for (const timestamp of [Date.now(), Date.now() * 1000]) {
    const date = new Date().toISOString().slice(0, 10);
    const checkin = data.replace('task%3A' + id, 'checkin%3A' + date + '&timestamp=' + timestamp);
    const proof = sign('sha256', Buffer.from(checkin), privateKey).toString('base64url');
    const callback = '/rewards/verify?' + checkin + '&signature=' + proof + '&key_id=7';
    assert.deepEqual(await verifyAd(callback), { userId, kind: 'checkin', id: date, transaction: 'receipt' });
  }
  process.env.ADMOB_UNIT_ID = 'publisher/456';
  await assert.rejects(verifyAd(url), { code: 'INVALID_REWARD' });
});
