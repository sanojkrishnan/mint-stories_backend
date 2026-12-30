const express = require('express');
const { createAuthController } = require('../controllers/auth.controller');
const { createAuthMiddleware } = require('../middleware/auth.middleware');
const {
  guestBodySchema,
  refreshBodySchema,
  validateBody,
} = require('../validators/auth.validator');
const User = require('../models/User');
const { createAuthService } = require('../services/auth.service');

/** Creates auth routes with injectable service and user-model dependencies. */
function createAuthRoutes({ authService = createAuthService(), userModel = User } = {}) {
  const router = express.Router();
  const { requestWindowMs, requestLimits } = require('../config/policy');
  const { requestLimit } = require('../middleware/security');
  const controller = createAuthController(authService);

  router.post('/guest', requestLimit(requestLimits.guest), validateBody(guestBodySchema), controller.createGuest);
  router.post('/refresh', requestLimit(requestLimits.refresh), validateBody(refreshBodySchema), controller.refresh);
  router.post('/logout', validateBody(refreshBodySchema), controller.logout);
  const limit = require('express-rate-limit').rateLimit({ windowMs: requestWindowMs, limit: requestLimits.signIn });
  router.post('/social', limit, createAuthMiddleware({ userModel }),
    validateBody(require('../validators/auth.validator').socialBody), controller.social);
  return router;
}

module.exports = { createAuthRoutes };
