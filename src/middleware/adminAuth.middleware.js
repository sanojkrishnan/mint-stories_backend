const { isRevoked } = require('../services/session.service');
const { ApiError } = require('./errorHandler');
const AdminUser = require('../models/AdminUser');
const { verifyAdminToken } = require('../services/token.service');

/** Creates middleware that authenticates an admin token and checks allowed roles. */
function createAdminAuthMiddleware({ AdminUserModel = AdminUser, roles = [] } = {}) {
  /** Verifies the separate admin token and resolves its current database role. */
  async function authenticateAdmin(request, _response, next) {
    const authorization = request.get('authorization');

    if (!authorization || !authorization.startsWith('Bearer ')) {
      next(new ApiError('Admin authentication is required.', 401, 'ADMIN_UNAUTHORIZED'));
      return;
    }

    let claims;
    try {
      claims = verifyAdminToken(authorization.slice('Bearer '.length), true);
    } catch (_error) {
      next(new ApiError('Admin token is invalid or expired.', 401, 'ADMIN_UNAUTHORIZED'));
      return;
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
