const nodemailer = require('nodemailer');
const { OTP_CODE_LIFETIME_MS } = require('../config/policy');
const providers = require('../config/providers');
const { environment } = require('../config/env');
const { ApiError } = require('../middleware/errorHandler');

// Keep SMS gateway credentials separate from the SMTP transport.
function createOtpDelivery(config, createTransport = nodemailer.createTransport) {
  const mailer = config.smtp && createTransport(config.smtp.transport);

  // Send one private code to the address selected for this challenge.
  async function sendOtp(destination, code, recovery = false) {
    await deliver(destination, code, recovery);
    if (config.nodeEnv === 'development') {
      const channel = destination.includes('@') ? 'email' : 'SMS';
      console.info(`[otp:development] ${channel} ${recovery ? 'password reset' : 'verification'}: ${code}`);
    }
  }

  // Only log codes that remain valid after the provider accepts delivery.
  async function deliver(destination, code, recovery) {
    const phone = /^\+\d+$/.test(destination);
    if (!phone && mailer) {
      const purpose = recovery ? 'password reset' : 'verification';
      const result = await mailer.sendMail({
        from: { name: 'Mint Stories', address: config.smtp.from },
        to: { address: destination, name: '' },
        subject: 'Mint Stories ' + purpose + ' code',
        text: 'Your Mint Stories ' + purpose + ' code is ' + code +
          '.\n\nIt expires in ' + OTP_CODE_LIFETIME_MS / 60000 + ' minutes. Never share this code. If you did not request it, ignore this email.',
      });
      if (!result.accepted?.length) throw new Error('Email was not accepted.');
      return;
    }
    const url = providers.smsUrl;
    const key = providers.smsToken;
    if (phone && url?.startsWith('https://') && key) {
      const result = await fetch(url, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(environment.smsTimeoutMs),
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel: 'sms', to: destination, code }),
      });
      if (!result.ok) throw new Error('SMS delivery failed.');
      return;
    }
    if (config.nodeEnv === 'development') return;
    throw new ApiError('Code delivery is not configured.', 503, 'EMAIL_UNAVAILABLE');
  }

  return { sendOtp };
}

module.exports = { ...createOtpDelivery(environment), createOtpDelivery };
