const test = require('node:test');
const assert = require('node:assert/strict');
const { createAuthService } = require('../src/services/auth.service');
const { createFakeModels } = require('../test-support/fakeModels');

// Control server time without waiting for a real five-minute window.
function setup(times) {
  const models = createFakeModels();
  let code;
  const service = createAuthService({
    ...models,
    clock: () => new Date(times.shift() ?? 300000),
    email: {
      // Capture delivery without sending or printing the code.
      async sendOtp(destination, value) { code = value; },
    },
  });
  return { service, received: () => code, models };
}

const password = 'test only long passphrase';
const email = 'viewer@example.com';

// Allow the final millisecond before expiry.
test('email signup accepts an OTP at 299999 ms', async () => {
  const { service, received, models } = setup([0, 299999, 299999]);
  await service.requestOtp(email);
  await service.verifyOtp(email, received(), null, undefined, 'Viewer', password);
  assert.equal(models.users.length, 1);
});

// Enforce the same cutoff at lookup and at atomic consumption.
test('signup rejects OTPs at five minutes, including during verification', async () => {
  for (const times of [[0, 300000], [0, 299999, 300000]]) {
    const { service, received, models } = setup(times);
    await service.requestOtp(email);
    await assert.rejects(service.verifyOtp(email, received(), null, undefined, 'Viewer', password),
      { code: 'INVALID_OTP' });
    assert.equal(models.users.length, 0);
  }
});

// Both recovery channels share the signup lifetime.
test('SMS and email recovery reject OTPs exactly at five minutes', async () => {
  for (const contact of [{ email }, { phone: '+919999999999' }]) {
    const { service, received } = setup([0, 300000]);
    await service.passwords.request(contact);
    await assert.rejects(service.passwords.reset({ ...contact, code: received(), newPassword: password }),
      { code: 'INVALID_OTP' });
  }
});
