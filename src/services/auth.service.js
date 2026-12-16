const verifyGoogle = require('./google.service');
const User = require('../models/User');
const RefreshToken = require('../models/RefreshToken');
const OtpCode = require('../models/OtpCode');
const tokenService = require('./token.service');
const emailService = require('./email.service');
const { ApiError } = require('../middleware/errorHandler');

/** Returns the current time for token/session expiry calculations. */
function currentTime() {
  return new Date();
}

/** Creates auth operations using injectable persistence and token dependencies. */
function createAuthService({
  UserModel = User,
  RefreshTokenModel = RefreshToken,
  OtpCodeModel = OtpCode,
  tokens = tokenService,
  email = emailService,
  clock = currentTime,
} = {}) {
  /** Persists a refresh-token hash and returns the raw token only to the caller. */
  async function issueTokenPair(user) {
    const accessToken = tokens.createAccessToken(user);
    const refreshToken = tokens.createRefreshToken();
    const now = clock();

    await RefreshTokenModel.create({
      userId: user._id,
      tokenHash: tokens.hashRefreshToken(refreshToken),
      expiresAt: new Date(now.getTime() + tokens.REFRESH_TOKEN_LIFETIME_MS),
      createdAt: now,
    });

    return {
      accessToken,
      refreshToken,
      tokenType: 'Bearer',
      expiresIn: tokens.ACCESS_TOKEN_LIFETIME_SECONDS,
      user: { id: String(user._id), type: user.type, email: user.email || null },
    };
  }

  /** Creates a guest user and returns a newly issued access/refresh token pair. */
  async function createGuest() {
    const user = await UserModel.create({ type: 'guest' });
    return issueTokenPair(user);
  }

  /** Consumes a valid refresh token and issues a newly rotated token pair. */
  async function refresh(rawRefreshToken) {
    const now = clock();
    const tokenRecord = await RefreshTokenModel.findOneAndDelete({
      tokenHash: tokens.hashRefreshToken(rawRefreshToken),
      expiresAt: { $gt: now },
    });

    if (!tokenRecord) {
      throw new ApiError('Refresh token is invalid or expired.', 401, 'INVALID_REFRESH_TOKEN');
    }

    const user = await UserModel.findById(tokenRecord.userId);

    if (!user) {
      throw new ApiError('Refresh token is invalid or expired.', 401, 'INVALID_REFRESH_TOKEN');
    }

    return issueTokenPair(user);
  }

  /** Revokes the supplied refresh token and returns an idempotent logout result. */
  async function logout(rawRefreshToken) {
    await RefreshTokenModel.deleteOne({ tokenHash: tokens.hashRefreshToken(rawRefreshToken) });
    return { loggedOut: true };
  }

  /** Stores a hashed email code and sends it through the email service. */
  async function requestOtp(emailAddress) {
    const code = tokens.createOtpCode();
    const codeHash = tokens.hashOtpCode(emailAddress, code);
    const now = clock();

    await OtpCodeModel.deleteMany({ email: emailAddress });
    await OtpCodeModel.create({
      email: emailAddress,
      codeHash,
      expiresAt: new Date(now.getTime() + tokens.OTP_CODE_LIFETIME_MS),
      attempts: 0,
    });

    try {
      await email.sendOtp(emailAddress, code);
    } catch (_error) {
      await OtpCodeModel.deleteMany({ email: emailAddress, codeHash });
      throw new ApiError('Code delivery is currently unavailable.', 503, 'EMAIL_UNAVAILABLE');
    }

    return {
      message: 'If the address can receive a code, one will be sent.',
      expiresIn: tokens.OTP_CODE_LIFETIME_MS / 1000,
    };
  }

  /** Verifies and consumes an OTP before logging in or upgrading the current account. */
  async function verifyOtp(emailAddress, code, authenticatedUser = null, idToken, displayName) {
    const identity = idToken && await verifyGoogle(idToken);
    if (identity && identity.email !== emailAddress) throw new ApiError('Email mismatch.', 400, 'INVALID_GOOGLE');
    const now = clock();
    const otpRecord = await OtpCodeModel.findOneAndUpdate(
      {
        email: emailAddress,
        expiresAt: { $gt: now },
        attempts: { $lt: 5 },
      },
      { $inc: { attempts: 1 } },
      { new: true, sort: { expiresAt: -1 } },
    );

    if (!otpRecord || !tokens.verifyOtpCode(emailAddress, code, otpRecord.codeHash)) {
      throw new ApiError('OTP is invalid, expired, or has no attempts remaining.', 400, 'INVALID_OTP');
    }

    const contact = emailAddress.startsWith('+') ? { phone: emailAddress } : { email: emailAddress };
    const existingUser = await UserModel.findOne(contact);
    if (authenticatedUser?.type === 'registered' && String(existingUser?._id) !== String(authenticatedUser._id)) {
      throw new ApiError('Account mismatch.', 409, 'ACCOUNT_MISMATCH');
    }
    if (identity && existingUser?.googleId && existingUser.googleId !== identity.googleId) {
      throw new ApiError('Google account mismatch.', 409, 'ACCOUNT_MISMATCH');
    }

    const consumption = await OtpCodeModel.deleteOne({
      _id: otpRecord._id,
      attempts: otpRecord.attempts,
      codeHash: otpRecord.codeHash,
    });

    if (consumption.deletedCount !== 1) {
      throw new ApiError('OTP is invalid, expired, or has already been used.', 400, 'INVALID_OTP');
    }

    let user = existingUser;
    const name = identity?.displayName || displayName;
    if (user && ((identity && !user.googleId) || (name && !user.displayName))) {
      if (identity) user.googleId = identity.googleId;
      if (name && !user.displayName) user.displayName = name;
      await user.save();
    }
    if (!user) {
      const registration = { ...contact, ...identity, displayName: name, type: 'registered', coins: 100 };
      if (authenticatedUser) {
        Object.assign(authenticatedUser, registration);
        authenticatedUser.$where = { type: 'guest' };
        user = await authenticatedUser.save();
        await RefreshTokenModel.deleteMany({ userId: user._id });
      } else {
        user = await UserModel.create(registration);
      }
    }
    return issueTokenPair(user);
  }

  // Verify the provider before sending an OTP to its address.
  async function google(idToken) {
    const identity = await verifyGoogle(idToken);
    await requestOtp(identity.email);
    return { email: identity.email };
  }

  return { google, createGuest, refresh, logout, requestOtp, verifyOtp };
}

module.exports = { createAuthService };
