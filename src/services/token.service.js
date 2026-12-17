const { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } = require('node:crypto');
const jwt = require('jsonwebtoken');
const { environment } = require('../config/env');

const ACCESS_TOKEN_LIFETIME_SECONDS = 15 * 60;
const REFRESH_TOKEN_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
const OTP_CODE_LIFETIME_MS = 5 * 60 * 1000;
const ADMIN_TOKEN_LIFETIME_SECONDS = 60 * 60;

/** Signs an access token for a user for the configured 15-minute lifetime. */
function createAccessToken(user) {
  return jwt.sign(
    { sub: String(user._id), accountType: user.type, sessionVersion: user.sessionVersion ?? 0 },
    environment.jwtAccessSecret,
    { algorithm: 'HS256', expiresIn: ACCESS_TOKEN_LIFETIME_SECONDS, issuer: 'mint-stories-api' },
  );
}

/** Creates an opaque refresh token with enough entropy for long-lived use. */
function createRefreshToken() {
  return randomBytes(32).toString('base64url');
}

/** Hashes an opaque refresh token before it is stored or queried. */
function hashRefreshToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

/** HMAC-hashes an OTP with a server-side secret before persistence. */
function hashOtpCode(email, code) {
  return createHmac('sha256', environment.otpHashSecret)
    .update(`${email.toLowerCase()}:${code}`)
    .digest('hex');
}

/** Creates a zero-padded six-digit email verification code. */
function createOtpCode() {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

/** Compares a supplied OTP with its stored hash without timing-sensitive string comparison. */
function verifyOtpCode(email, code, storedHash) {
  const actualHash = Buffer.from(hashOtpCode(email, code), 'hex');
  const expectedHash = Buffer.from(storedHash, 'hex');

  return actualHash.length === expectedHash.length && timingSafeEqual(actualHash, expectedHash);
}

/** Verifies an access token and returns its user identifier. */
function verifyAccessToken(token, includeType = false) {
  const payload = jwt.verify(token, environment.jwtAccessSecret, {
    algorithms: ['HS256'],
    issuer: 'mint-stories-api',
  });

  return includeType ? payload : String(payload.sub);
}

/** Signs an admin-only token that cannot be verified as a user access token. */
function createAdminToken(admin) {
  return jwt.sign(
    { sub: String(admin._id), tokenType: 'admin' },
    environment.jwtAdminSecret,
    { algorithm: 'HS256', expiresIn: ADMIN_TOKEN_LIFETIME_SECONDS, issuer: 'mint-stories-admin' },
  );
}

/** Verifies the separate admin token secret, issuer, and token type. */
function verifyAdminToken(token) {
  const payload = jwt.verify(token, environment.jwtAdminSecret, {
    algorithms: ['HS256'],
    issuer: 'mint-stories-admin',
  });

  if (payload.tokenType !== 'admin') {
    throw new Error('Token is not an admin token.');
  }

  return payload.sub;
}

module.exports = {
  ACCESS_TOKEN_LIFETIME_SECONDS,
  ADMIN_TOKEN_LIFETIME_SECONDS,
  OTP_CODE_LIFETIME_MS,
  REFRESH_TOKEN_LIFETIME_MS,
  createAccessToken,
  createAdminToken,
  createOtpCode,
  createRefreshToken,
  hashOtpCode,
  hashRefreshToken,
  verifyAccessToken,
  verifyAdminToken,
  verifyOtpCode,
};
