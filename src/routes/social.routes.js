const express = require('express');
const Joi = require('joi');
const controller = require('../controllers/social.controller');
const { createAuthMiddleware } = require('../middleware/auth.middleware');
const { validateUserParams } = require('../validators/user.validator');

const identifier = Joi.string().hex().length(24);
const params = validateUserParams(Joi.object({ episodeId: identifier.required() }));

// Require a viewer token for all guest and member interactions.
function createSocialRoutes(userModel) {
  const router = express.Router();
  const authenticate = createAuthMiddleware({ userModel });
  router.get('/:episodeId/social', authenticate, params, controller.getSocialState);
  router.post('/:episodeId/social/start', authenticate, params, controller.getSocialState);
  router.post('/:episodeId/share', authenticate, params, controller.recordShare);
  router.put('/:episodeId/like', authenticate, params, controller.setLike);
  router.delete('/:episodeId/like', authenticate, params, controller.setLike);
  return router;
}

module.exports = { createSocialRoutes };
