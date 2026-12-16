const { environment } = require('../config/env');
const { ApiError } = require('../middleware/errorHandler');

/** Sends an OTP through the configured provider or logs it only in development. */
async function sendOtp(email, code) {
  const url = process.env.OTP_DELIVERY_URL;
  const key = process.env.OTP_DELIVERY_TOKEN;
  if (url?.startsWith('https://') && key) {
    const result = await fetch(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel: email.startsWith('+') ? 'sms' : 'email', to: email, code }),
    });
    if (!result.ok) throw new Error('Delivery failed');
    return;
  }
  if (environment.nodeEnv === 'development') {
    console.info(`[email-service:development] OTP for ${email}: ${code}`);
    return;
  }

  throw new ApiError('Email delivery is not configured.', 503, 'EMAIL_UNAVAILABLE');
}

module.exports = { sendOtp };
