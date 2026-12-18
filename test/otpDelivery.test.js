const test = require('node:test');
const assert = require('node:assert/strict');
const nodemailer = require('nodemailer');
const { smtpSettings } = require('../src/config/smtp');
const { createOtpDelivery } = require('../src/services/email.service');
const { createAuthService } = require('../src/services/auth.service');
const { createFakeModels } = require('../test-support/fakeModels');

const settings = {
  NODE_ENV: 'production', SMTP_HOST: 'smtp.example.com', SMTP_USER: 'sender',
  SMTP_PASS: 'test-only', SMTP_FROM: 'sender@example.com',
};

// Production must never send credentials over a plaintext connection.
test('SMTP configuration enforces TLS and requires sender credentials', () => {
  assert.equal(smtpSettings({ NODE_ENV: 'development', SMTP_PORT: '587' }), null);
  assert.throws(() => smtpSettings({ NODE_ENV: 'production' }), /SMTP_HOST/);
  assert.throws(() => smtpSettings({ ...settings, SMTP_PASS: '' }), /SMTP_PASS/);
  assert.equal(smtpSettings(settings).transport.requireTLS, true);
  assert.equal(smtpSettings({ ...settings, SMTP_PORT: '465' }).transport.secure, true);
});

// Compose real Nodemailer messages entirely in memory.
test('signup and recovery send private six-digit email codes', async () => {
  const messages = [];
  const transport = nodemailer.createTransport({ jsonTransport: true });
  const email = createOtpDelivery({ smtp: smtpSettings(settings) }, () => ({
    // Simulate successful acceptance after message generation.
    async sendMail(options) {
      const result = await transport.sendMail(options);
      messages.push(JSON.parse(result.message));
      return { accepted: [options.to.address] };
    },
  }));
  const auth = createAuthService({ ...createFakeModels(), email });
  await auth.requestOtp('reader@example.com');
  await auth.passwords.request({ email: 'reader@example.com' });
  assert.match(messages[0].subject, /verification/);
  assert.match(messages[1].subject, /password reset/);
  for (const message of messages) {
    assert.equal(message.from.address, settings.SMTP_FROM);
    assert.equal(message.to[0].address, 'reader@example.com');
    assert.match(message.text, /\b\d{6}\b/);
    assert.match(message.text, /5 minutes/);
  }
});

// Simulate an SMTP rejection and keep phone delivery independent.
test('rejected email invalidates the OTP and SMS still uses the gateway', async context => {
  const models = createFakeModels();
  const email = createOtpDelivery({ smtp: smtpSettings(settings) }, () => ({
    // Reject the only recipient.
    async sendMail() { return { accepted: [] }; },
  }));
  const auth = createAuthService({ ...models, email });
  await assert.rejects(auth.requestOtp('reader@example.com'), { statusCode: 503 });
  assert.equal(models.otpCodes.length, 0);
  const previous = process.env;
  process.env = { ...previous, OTP_DELIVERY_URL: 'https://sms.example.com', OTP_DELIVERY_TOKEN: 'test' };
  context.after(() => { process.env = previous; });
  context.mock.method(global, 'fetch', async (url, options) => {
    assert.equal(url, 'https://sms.example.com');
    assert.equal(JSON.parse(options.body).channel, 'sms');
    return { ok: true };
  });
  await auth.requestOtp('+919999999999');
  assert.equal(global.fetch.mock.callCount(), 1);
});

// Print valid codes only in development, without logging contact details.
test('development logs configured email and SMS codes while production stays silent', async context => {
  const log = context.mock.method(console, 'info', () => {});
  const previous = process.env;
  process.env = { ...previous, OTP_DELIVERY_URL: 'https://sms.example.com', OTP_DELIVERY_TOKEN: 'test' };
  context.after(() => { process.env = previous; });
  context.mock.method(global, 'fetch', async () => ({ ok: true }));
  for (const nodeEnv of ['development', 'production']) {
    const delivery = createOtpDelivery({ nodeEnv, smtp: smtpSettings(settings) }, () => ({
      // Accept the test recipient without sending email.
      async sendMail() { return { accepted: ['reader@example.com'] }; },
    }));
    await delivery.sendOtp('reader@example.com', '012345');
    await delivery.sendOtp('+919999999999', '654321', true);
  }
  assert.deepEqual(log.mock.calls.map(call => call.arguments[0]), [
    '[otp:development] email verification: 012345',
    '[otp:development] SMS password reset: 654321',
  ]);
});
