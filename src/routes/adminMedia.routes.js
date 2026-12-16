const express = require('express');
const { createAdminMediaController } = require('../controllers/adminMedia.controller');
const { createAdminAuthMiddleware } = require('../middleware/adminAuth.middleware');
const { createVideoUploadMiddleware } = require('../middleware/videoUpload.middleware');
const { idParamsSchema, validateAdminParams } = require('../validators/admin.validator');
const { createAdminMediaService } = require('../services/adminMedia.service');
const AdminUser = require('../models/AdminUser');

/** Creates authenticated admin episode-upload routes. */
function createAdminMediaRoutes({
  adminMediaService = createAdminMediaService(),
  adminUserModel = AdminUser,
} = {}) {
  const router = express.Router();
  const controller = createAdminMediaController(adminMediaService);
  const requireAdmin = createAdminAuthMiddleware({
    AdminUserModel: adminUserModel,
    roles: ['super_admin', 'editor'],
  });

  router.post(
    '/episodes/:id/upload',
    requireAdmin,
    validateAdminParams(idParamsSchema),
    createVideoUploadMiddleware(),
    controller.uploadEpisode,
  );

  return router;
}

module.exports = { createAdminMediaRoutes };
