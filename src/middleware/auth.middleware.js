const { ApiError } = require('./errorHandler');
const User = require('../models/User');
const { verifyAccessToken } = require('../services/token.service');

/** Builds optional or required access-token middleware with an injectable user model. */
function createAuthMiddleware({ userModel = User, optional = false } = {}) {
  /** Verifies the bearer token and loads the current user into the request. */
  async function authenticateRequest(request, _response, next) {
    const authorization = request.get('authorization');

    if (!authorization && optional) {
      next();
      return;
    }

    if (!authorization || !authorization.startsWith('Bearer ')) {
      next(new ApiError('Authentication is required.', 401, 'UNAUTHORIZED'));
      return;
    }

    let payload;

    try {
      payload = verifyAccessToken(authorization.slice('Bearer '.length), true);
    } catch (_error) {
      next(new ApiError('Access token is invalid or expired.', 401, 'UNAUTHORIZED'));
      return;
    }

    const user = await userModel.findById(payload.sub);

    if (!user || user.deletionPending || (payload.sessionVersion ?? 0) !== (user.sessionVersion ?? 0) || (user.type === 'registered' && payload.accountType !== 'registered')) {
      next(new ApiError('Access token is invalid or expired.', 401, 'UNAUTHORIZED'));
      return;
    }

    request.user = user;
    next();
  }

  return authenticateRequest;
}

module.exports = { createAuthMiddleware };
