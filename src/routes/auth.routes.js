const express = require('express');
const { createAuthController } = require('../controllers/auth.controller');
const { createAuthMiddleware } = require('../middleware/auth.middleware');
const {
  passwordBodies,
  guestBodySchema,
  otpConfirmBodySchema,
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
  const { requestLimit } = require('../middleware/security');
  const controller = createAuthController(authService);

  router.post('/guest', requestLimit(20), validateBody(guestBodySchema), controller.createGuest);
  router.post('/refresh', requestLimit(100), validateBody(refreshBodySchema), controller.refresh);
  router.post('/logout', validateBody(refreshBodySchema), controller.logout);
  const limit = require('express-rate-limit').rateLimit({ windowMs: 600000, limit: 10 });
  const passwordLimit = require('express-rate-limit').rateLimit({
    windowMs: 600000, limit: 10,
    message: { success: false, code: 'RATE_LIMIT', message: 'Too many attempts. Try again in ten minutes.' },
  });
  router.post('/password/request', limit, validateBody(passwordBodies.request), controller.password('request'));
  router.post('/password/login', passwordLimit, validateBody(passwordBodies.login), controller.password('login'));
  router.post('/password/reset', passwordLimit, validateBody(passwordBodies.reset), controller.password('reset'));
  router.post('/password/change', createAuthMiddleware({ userModel }), require('../middleware/registered'),
    passwordLimit, validateBody(passwordBodies.change), controller.password('change'));
  router.post('/google', limit, validateBody(require('../validators/auth.validator').googleBody), controller.google);
  router.post('/otp/request', limit, validateBody(otpRequestBodySchema), controller.requestOtp);
  router.post('/otp/confirm', requestLimit(30), validateBody(otpConfirmBodySchema), controller.confirmOtp);
  const optionalAuth = createAuthMiddleware({ userModel, optional: true });
  router.post(
    '/otp/verify', requestLimit(30),
    validateBody(otpVerifyBodySchema),
    optionalAuth,
    controller.verifyOtp,
  );

  return router;
}

module.exports = { createAuthRoutes };
