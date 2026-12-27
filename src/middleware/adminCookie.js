const { environment } = require('../config/env');
const { ApiError } = require('./errorHandler');

const secure = environment.nodeEnv === 'production';
const cookieName = secure ? '__Host-mint-admin' : 'mint-admin';
const options = { httpOnly: true, sameSite: 'strict', secure, path: secure ? '/' : '/api/v1/admin' };

// Require a non-simple browser request from a configured admin origin, including at login.
function checkAdminRequest(request) {
  const origin = request.get('origin');
  if (request.get('x-mint-admin') !== '1' || request.get('sec-fetch-site') === 'cross-site' ||
      (origin && !environment.corsOrigins.includes(origin))) {
    throw new ApiError('Admin request rejected.', 403, 'FORBIDDEN');
  }
}

// Refuse ambiguous cookie values and never accept a bearer header as an admin session.
function readAdminCookie(request) {
  const prefix = cookieName + '=';
  const cookies = (request.get('cookie') || '').split(';').map(value => value.trim())
    .filter(value => value.startsWith(prefix));
  if (cookies.length !== 1 || request.get('authorization')) return;
  return cookies[0].slice(prefix.length);
}

// Use the signed deadline so the cookie cannot outlive the two-hour session.
function setAdminCookie(response, token, expiresAt) {
  response.cookie(cookieName, token, { ...options, expires: new Date(expiresAt) });
}

// Remove only the scoped admin credential on confirmed sign-out.
function clearAdminCookie(response) {
  response.clearCookie(cookieName, options);
}

module.exports = { checkAdminRequest, readAdminCookie, setAdminCookie, clearAdminCookie, cookieName };
