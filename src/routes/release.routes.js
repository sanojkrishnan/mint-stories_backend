const express = require('express');
const Joi = require('joi');
const controller = require('../controllers/release.controller');
const { createAuthMiddleware } = require('../middleware/auth.middleware');
const { validateUserBody } = require('../validators/user.validator');
const { validateParams, dramaIdParamsSchema } = require('../validators/catalogue.validator');

// Require a viewer session for recommendations and release alerts.
module.exports = function releaseRoutes(userModel) {
  const router = express.Router();
  const viewer = createAuthMiddleware({ userModel });
  router.get('/dramas/:dramaId/next', viewer, validateParams(dramaIdParamsSchema), controller.nextDrama);
  router.get('/releases', viewer, controller.list);
  router.put('/me/push', viewer, validateUserBody(Joi.object({
    token: Joi.string().max(256).pattern(/^Expo(nent)?PushToken\[[\w-]+\]$/).required(),
    enabled: Joi.boolean().required(),
  }).required()), controller.subscribe);
  return router;
};
