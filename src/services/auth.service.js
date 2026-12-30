const { randomBytes } = require('node:crypto');
const { revokeSession, isRevoked } = require('./session.service');
const offers = require('./offerHistory.service');
const User = require('../models/User');
const RefreshToken = require('../models/RefreshToken');
const tokenService = require('./token.service');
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
  tokens = tokenService,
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

  const social = require('./socialLogin.service')({ UserModel, RefreshTokenModel, OfferHistoryModel, clock, issueTokenPair });
  return { social, createGuest, refresh, logout };
}

module.exports = { createAuthService };
