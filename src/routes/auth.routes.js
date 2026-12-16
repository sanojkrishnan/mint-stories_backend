const express = require('express');
const { createAuthController } = require('../controllers/auth.controller');
const { createAuthMiddleware } = require('../middleware/auth.middleware');
const {
  guestBodySchema,
  otpRequestBodySchema,
  otpVerifyBodySchema,
  refreshBodySchema,
  validateBody,
} = require('../validators/auth.validator');
const User = require('../models/User');
const { createAuthService } = require('../services/auth.service');

/** Creates auth routes with injectable service and user-model dependencies. */
function createAuthRoutes({ authService = createAuthService(), userModel = User } = {}) {
  const router = express.Router();
  const controller = createAuthController(authService);

  router.post('/guest', validateBody(guestBodySchema), controller.createGuest);
  router.post('/refresh', validateBody(refreshBodySchema), controller.refresh);
  router.post('/logout', validateBody(refreshBodySchema), controller.logout);
  const limit = require('express-rate-limit').rateLimit({ windowMs: 600000, limit: 10 });
  router.post('/google', limit, validateBody(require('../validators/auth.validator').googleBody), controller.google);
  router.post('/otp/request', limit, validateBody(otpRequestBodySchema), controller.requestOtp);
  const optionalAuth = createAuthMiddleware({ userModel, optional: true });
  router.post(
    '/otp/verify',
    validateBody(otpVerifyBodySchema),
    optionalAuth,
    controller.verifyOtp,
  );

  return router;
}

module.exports = { createAuthRoutes };
