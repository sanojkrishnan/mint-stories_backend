const registered = require('../middleware/registered');
const express = require('express');
const { createUserController } = require('../controllers/user.controller');
const { createAuthMiddleware } = require('../middleware/auth.middleware');
const { createUserService } = require('../services/user.service');
const {
  favoriteListQuerySchema,
  historyListQuerySchema,
  historyUpdateBodySchema,
  dramaIdParamsSchema,
  profileUpdateBodySchema,
  validateUserBody,
  validateUserQuery,
  validateUserParams,
} = require('../validators/user.validator');
const User = require('../models/User');

/** Creates authenticated user routes with injectable service and user model. */
function createUserRoutes({ userService = createUserService(), userModel = User } = {}) {
  const router = express.Router();
  const controller = createUserController(userService);
  const requireAuth = createAuthMiddleware({ userModel });

  router.get('/me', requireAuth, controller.getProfile);
  router.put('/me', requireAuth, validateUserBody(profileUpdateBodySchema), controller.updateProfile);
  router.get(
    '/me/favorites',
    requireAuth,
    validateUserQuery(favoriteListQuerySchema),
    controller.listFavorites,
  );
  router.put(
    '/history',
    requireAuth,
    validateUserBody(historyUpdateBodySchema),
    controller.saveHistory,
  );
  router.post(
    '/favorites/:dramaId',
    requireAuth, registered,
    validateUserParams(dramaIdParamsSchema),
    controller.addFavorite,
  );
  router.delete(
    '/favorites/:dramaId',
    requireAuth, registered,
    validateUserParams(dramaIdParamsSchema),
    controller.removeFavorite,
  );
  router.get(
    '/me/history',
    requireAuth,
    validateUserQuery(historyListQuerySchema),
    controller.listHistory,
  );

  return router;
}

module.exports = { createUserRoutes };
