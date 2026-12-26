const { randomBytes } = require('node:crypto');
const { revokeSession, isRevoked } = require('./session.service');
const { signupCoins } = require('../config/rewards');
const offers = require('./offerHistory.service');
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
  OfferHistoryModel,
  RefreshTokenModel = RefreshToken,
  OtpCodeModel = OtpCode,
  tokens = tokenService,
  email = emailService,
  clock = currentTime,
} = {}) {
  /** Persists a refresh-token hash and returns the raw token only to the caller. */
  async function issueTokenPair(user, sessionId = randomBytes(24).toString('hex')) {
    if (user.deletionPending) throw new ApiError('Account unavailable.', 401, 'SESSION_CHANGED');
    const accessToken = tokens.createAccessToken(user, sessionId);
    const refreshToken = tokens.createRefreshToken();
    const now = clock();

    await RefreshTokenModel.create({
      userId: user._id,
      sessionId,
      sessionVersion: user.sessionVersion ?? 0,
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
  async function createGuest(installationId) {
    const installationHash = offers.installationHash(installationId);
    const returningViewer = !installationHash || await offers.returningViewer({ installationHash }, OfferHistoryModel);
    const user = await UserModel.create({ type: 'guest', installationHash, returningViewer });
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

    if (!user || isRevoked(user, tokenRecord.sessionId) || (tokenRecord.sessionVersion ?? 0) !== (user.sessionVersion ?? 0)) {
      throw new ApiError('Refresh token is invalid or expired.', 401, 'INVALID_REFRESH_TOKEN');
    }

    return issueTokenPair(user, tokenRecord.sessionId);
  }

  /** Revokes the supplied refresh token and returns an idempotent logout result. */
  async function logout(rawRefreshToken) {
    const record = await RefreshTokenModel.findOneAndDelete({
      tokenHash: tokens.hashRefreshToken(rawRefreshToken), expiresAt: { $gt: clock() },
    });
    if (record?.sessionId) {
      await revokeSession(UserModel, record.userId, record.sessionId,
        new Date(clock().getTime() + tokens.ACCESS_TOKEN_LIFETIME_SECONDS * 1000));
    }
    return { loggedOut: true };
  }

  /** Store a hashed code and deliver it by SMS or email. */
  async function requestOtp(destination, prefix = '') {
    const emailAddress = prefix + destination;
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
      await email.sendOtp(destination, code, prefix === 'password:');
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
  async function verifyOtp(emailAddress, code, authenticatedUser = null, idToken, displayName, password) {
    const identity = idToken && await verifyGoogle(idToken);
    if (identity && identity.email !== emailAddress) throw new ApiError('Email mismatch.', 400, 'INVALID_GOOGLE');
    const consume = await checkCode(emailAddress, code);
    return completeLogin(emailAddress, authenticatedUser, identity, displayName, consume, password);
  }

  // Count attempts and return a single-use operation bound to the checked record.
  async function checkCode(emailAddress, code) {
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

    // Reject concurrent use or replacement of the same challenge.
    return async function consume(replacement) {
      const filter = {
        expiresAt: { $gt: clock() },
        _id: otpRecord._id, attempts: otpRecord.attempts, codeHash: otpRecord.codeHash,
      };
      const result = replacement
        ? await OtpCodeModel.updateOne(filter, { $set: { codeHash: tokens.hashOtpCode(emailAddress, replacement), attempts: 0 } })
        : await OtpCodeModel.deleteOne(filter);
      if ((result.deletedCount ?? result.modifiedCount) !== 1) throw new ApiError('Code expired or already used.', 400, 'INVALID_OTP');
    };
  }

  // Replace the six-digit code atomically without extending its expiry or issuing a session.
  async function confirmOtp({ phone, email, code, purpose }) {
    const destination = (purpose === 'reset' ? 'password:' : '') + (phone || email);
    const consume = await checkCode(destination, code);
    const verificationToken = require('node:crypto').randomBytes(32).toString('hex');
    await consume(verificationToken);
    return { verificationToken };
  }

  // Preserve guest records when creating the first verified account.
  async function completeLogin(emailAddress, authenticatedUser, identity, displayName, consume, password) {
    const contact = /^\+\d+$/.test(emailAddress) ? { phone: emailAddress } : { email: emailAddress };
    const existingUser = await UserModel.findOne(contact, '+passwordHash');
    if (authenticatedUser?.type === 'registered' && String(existingUser?._id) !== String(authenticatedUser._id)) {
      throw new ApiError('Account mismatch.', 409, 'ACCOUNT_MISMATCH');
    }
    if (identity && existingUser?.googleId && existingUser.googleId !== identity.googleId) {
      throw new ApiError('Google account mismatch.', 409, 'ACCOUNT_MISMATCH');
    }

    await consume();

    // Reveal a conflict only after the contact owner verifies the code.
    if (existingUser && !identity) {
      throw new ApiError('This email or phone number is already registered. Sign in to continue.',
        409, 'CONTACT_ALREADY_REGISTERED');
    }
    if (existingUser && !await passwords.matches(password, existingUser.passwordHash)) {
      throw new ApiError('Account already exists. Sign in with your password or use Forgot password.', 400, 'INVALID_CREDENTIALS');
    }
    if (existingUser) await require('./guestMerge.service').mergeGuest(authenticatedUser, existingUser);
    let user = existingUser;
    const name = identity?.displayName || displayName;
    if (user && ((identity && !user.googleId) || (name && !user.displayName))) {
      if (identity) user.googleId = identity.googleId;
      if (name && !user.displayName) user.displayName = name;
      await user.save();
    }
    if (!user) {
      const returningViewer = await offers.returningViewer({
        ...contact, ...identity, installationHash: authenticatedUser?.installationHash,
      }, OfferHistoryModel);
      if (returningViewer && authenticatedUser?.installationHash) {
        await offers.remember({ installationHash: authenticatedUser.installationHash });
      }
      const registration = {
        ...contact, ...identity, displayName: name, type: 'registered',
        returningViewer, registeredAt: clock(),
        passwordHash: await passwords.hashPassword(password), sessionVersion: 1,
      };
      if (authenticatedUser) {
        Object.assign(authenticatedUser, registration);
        // Increment atomically so a concurrent guest task credit survives signup.
        if (!returningViewer) authenticatedUser.$inc('coins', signupCoins);
        authenticatedUser.$where = { type: 'guest', deletionPending: { $ne: true } };
        user = await authenticatedUser.save();
        await RefreshTokenModel.deleteMany({ userId: user._id });
      } else {
        user = await UserModel.create({ ...registration, coins: returningViewer ? 0 : signupCoins });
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

  const passwords = require('./password.service')({
    UserModel, RefreshTokenModel, OtpCodeModel, issueTokenPair, checkCode, requestOtp,
  });
  return { confirmOtp, passwords, google, createGuest, refresh, logout, requestOtp, verifyOtp };
}

module.exports = { createAuthService };
