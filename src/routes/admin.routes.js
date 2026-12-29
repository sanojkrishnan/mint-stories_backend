const Joi = require('joi');
const express = require('express');
const { createAdminController } = require('../controllers/admin.controller');
const { createAdminAuthMiddleware } = require('../middleware/adminAuth.middleware');
const {
  categoryBodySchema,
  dramaBodySchema,
  episodeBodySchema,
  idParamsSchema,
  loginBodySchema,
  pageQuerySchema,
  validateAdminBody,
  validateAdminParams,
  validateAdminQuery,
} = require('../validators/admin.validator');
const { createAdminService } = require('../services/admin.service');
const AdminUser = require('../models/AdminUser');

const ADMIN_ROLES = ['super_admin', 'editor'];

/** Creates admin login and role-protected catalog CRUD routes. */
function createAdminRoutes({
  adminService = createAdminService(),
  adminUserModel = AdminUser,
} = {}) {
  const router = express.Router();
  const controller = createAdminController(adminService);
  const requireAdmin = createAdminAuthMiddleware({
    AdminUserModel: adminUserModel,
    roles: ADMIN_ROLES,
  });

  // Only the read-only startup request can recover the CSRF token from a valid cookie.
  router.get('/session', createAdminAuthMiddleware({
    AdminUserModel: adminUserModel, roles: ADMIN_ROLES, restoreSession: true,
  }), controller.session);
  router.post('/logout', requireAdmin, controller.logout);
  router.post('/login', require('../middleware/security').requestLimit(require('../config/policy').requestLimits.adminLogin), validateAdminBody(loginBodySchema), controller.login);
  mountResourceRoutes(router, '/dramas', 'dramas', dramaBodySchema, ['title'], controller, requireAdmin);
  mountResourceRoutes(
    router,
    '/episodes',
    'episodes',
    episodeBodySchema,
    ['dramaId', 'episodeNumber'],
    controller,
    requireAdmin,
  );
  mountResourceRoutes(
    router,
    '/categories',
    'categories',
    categoryBodySchema,
    ['name', 'slug'],
    controller,
    requireAdmin,
  );

  return router;
}

/** Mounts list, detail, create, update, and delete operations for one resource. */
function mountResourceRoutes(router, path, resource, bodySchema, requiredFields, controller, requireAdmin) {
  const filters = {
    dramas: pageQuerySchema.keys({
      q: Joi.string().trim().max(200),
      status: Joi.string().valid('published', 'draft', 'hidden'),
    }),
    episodes: pageQuerySchema.keys({
      dramaId: Joi.string().hex().length(24),
      order: Joi.string().valid('asc', 'desc'),
    }),
    categories: pageQuerySchema.keys({ q: Joi.string().trim().max(200) }),
  };
  router.get(path, requireAdmin, validateAdminQuery(filters[resource]), controller.list(resource));
  router.post(
    path,
    requireAdmin,
    validateAdminBody(bodySchema, requiredFields),
    controller.create(resource),
  );
  router.get(
    `${path}/:id`,
    requireAdmin,
    validateAdminParams(idParamsSchema),
    controller.get(resource),
  );
  router.put(
    `${path}/:id`,
    requireAdmin,
    validateAdminParams(idParamsSchema),
    validateAdminBody(bodySchema),
    controller.update(resource),
  );
  router.delete(
    `${path}/:id`,
    requireAdmin,
    validateAdminParams(idParamsSchema),
    controller.remove(resource),
  );
}

module.exports = { createAdminRoutes };
