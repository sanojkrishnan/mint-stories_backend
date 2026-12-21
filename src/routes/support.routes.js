const express = require('express');
const Joi = require('joi');
const { requestWindowMs, requestLimits } = require('../config/policy');
const { rateLimit } = require('express-rate-limit');
const { createAuthMiddleware } = require('../middleware/auth.middleware');
const { createAdminAuthMiddleware } = require('../middleware/adminAuth.middleware');
const { validateUserBody, validateUserQuery } = require('../validators/user.validator');
const controller = require('../controllers/support.controller');

// Accept viewer submissions and restrict inbox reads to super admins.
module.exports = function supportRoutes(userModel, AdminUserModel) {
  const router = express.Router();
  const limit = rateLimit({ windowMs: requestWindowMs, limit: requestLimits.support });
  const body = Joi.object({
    kind: Joi.string().valid('contact', 'feedback').required(),
    message: Joi.string().trim().min(1).max(2000).required(),
    replyEmail: Joi.when('kind', {
      is: 'contact', then: Joi.string().trim().email().max(254).required(), otherwise: Joi.forbidden(),
    }),
  }).required();
  router.post('/support', createAuthMiddleware({ userModel }), limit, validateUserBody(body), controller.submit);
  router.get('/admin/support', createAdminAuthMiddleware({ AdminUserModel, roles: ['super_admin'] }),
    validateUserQuery(Joi.object({ before: Joi.string().hex().length(24) })), controller.inbox);
  return router;
};
