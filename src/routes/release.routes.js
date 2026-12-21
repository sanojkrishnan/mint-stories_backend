const express = require('express');
const Joi = require('joi');
const controller = require('../controllers/release.controller');
const { createAuthMiddleware } = require('../middleware/auth.middleware');
const { validateUserBody } = require('../validators/user.validator');
const { validateParams, validateQuery, dramaIdParamsSchema } = require('../validators/catalogue.validator');

// Require a viewer session for recommendations and release alerts.
module.exports = function releaseRoutes(userModel) {
  const router = express.Router();
  const viewer = createAuthMiddleware({ userModel });
  router.get('/dramas/:dramaId/next', viewer, validateParams(dramaIdParamsSchema), controller.nextDrama);
  router.get('/for-you/feed', viewer, validateQuery(Joi.object({
    before: Joi.string().length(24).hex(),
  })), controller.feed);
  router.get('/for-you', viewer, controller.forYou);
  router.get('/releases', viewer, controller.list);
  const releaseId = Joi.string().length(24).hex();
  const change = validateUserBody(Joi.object({ releaseId: releaseId.required() }).required());
  router.get('/me/notifications', viewer, validateQuery(Joi.object({ before: releaseId })), controller.unread);
  router.put('/me/notifications/open', viewer, change, controller.open);
  router.put('/me/notifications/clear', viewer, change, controller.clear);
  router.put('/me/push', viewer, validateUserBody(Joi.object({
    token: Joi.string().max(256).pattern(/^Expo(nent)?PushToken\[[\w-]+\]$/).required(),
    enabled: Joi.boolean().required(),
  }).required()), controller.subscribe);
  return router;
};
