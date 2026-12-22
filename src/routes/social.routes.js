const express = require('express');
const Joi = require('joi');
const controller = require('../controllers/social.controller');
const { createAuthMiddleware } = require('../middleware/auth.middleware');
const { validateUserParams, validateUserQuery, validateUserBody } = require('../validators/user.validator');

const identifier = Joi.string().hex().length(24);
const params = validateUserParams(Joi.object({ episodeId: identifier.required() }));
const query = validateUserQuery(Joi.object({ before: identifier }));
const body = validateUserBody(Joi.object({ text: Joi.string().trim().max(500).required() }));

// Require a viewer token for all guest and member interactions.
function createSocialRoutes(userModel) {
  const router = express.Router();
  const authenticate = createAuthMiddleware({ userModel });
  router.get('/:episodeId/social', authenticate, params, controller.getSocialState);
  router.post('/:episodeId/social/start', authenticate, params, controller.getSocialState);
  router.post('/:episodeId/share', authenticate, params, controller.recordShare);
  router.put('/:episodeId/like', authenticate, params, controller.setLike);
  router.delete('/:episodeId/like', authenticate, params, controller.setLike);
  router.get('/:episodeId/comments', authenticate, params, query, controller.listComments);
  router.post('/:episodeId/comments', authenticate, params, body, controller.addComment);
  return router;
}

module.exports = { createSocialRoutes };
