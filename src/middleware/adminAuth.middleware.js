const { checkAdminRequest, readAdminCookie } = require('./adminCookie');
const { isRevoked } = require('../services/session.service');
const { ApiError } = require('./errorHandler');
const AdminUser = require('../models/AdminUser');
const { verifyAdminToken } = require('../services/token.service');

/** Creates middleware that authenticates an admin token and checks allowed roles. */
function createAdminAuthMiddleware({ AdminUserModel = AdminUser, roles = [], restoreSession = false } = {}) {
  /** Verifies the separate admin token and resolves its current database role. */
  async function authenticateAdmin(request, _response, next) {
    const token = readAdminCookie(request);
    if (!token) {
      next(new ApiError('Admin authentication is required.', 401, 'ADMIN_UNAUTHORIZED'));
      return;
    }

    let claims;
    try {
      claims = verifyAdminToken(token, true);
    } catch (_error) {
      next(new ApiError('Admin token is invalid or expired.', 401, 'ADMIN_UNAUTHORIZED'));
      return;
    }

    checkAdminRequest(request);
    if (!(restoreSession && request.method === 'GET') && request.get('x-csrf-token') !== claims.sessionId) {
      throw new ApiError('Admin session changed. Sign in again.', 401, 'ADMIN_UNAUTHORIZED');
    }
    const admin = await AdminUserModel.findById(claims.sub);

    if (!admin || isRevoked(admin, claims.sessionId)) {
      next(new ApiError('Admin token is invalid or expired.', 401, 'ADMIN_UNAUTHORIZED'));
      return;
    }

    if (roles.length && !roles.includes(admin.role)) {
      next(new ApiError('Admin role is not allowed for this operation.', 403, 'FORBIDDEN'));
      return;
    }

    request.adminSession = claims;
    request.admin = admin;
    next();
  }

  return authenticateAdmin;
}

module.exports = { createAdminAuthMiddleware };
