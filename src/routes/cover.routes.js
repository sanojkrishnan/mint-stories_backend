const express = require('express');
const multer = require('multer');
const { ApiError } = require('../middleware/errorHandler');
const { createAdminAuthMiddleware } = require('../middleware/adminAuth.middleware');
const { idParamsSchema, validateAdminParams } = require('../validators/admin.validator');
const { createCoverController } = require('../controllers/cover.controller');

const { coverMaxMiB } = require('../config/policy');
const parseCover = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: coverMaxMiB * 1024 * 1024, files: 1, fields: 0 },
}).single('cover');

// Accept one bounded multipart file after authentication.
function receiveCover(request, response, next) {
  // Map malformed and oversized inputs to the API error envelope.
  function finishUpload(error) {
    if (error?.code === 'LIMIT_FILE_SIZE') {
      return next(new ApiError('Choose an image up to ' + coverMaxMiB + ' MiB.', 413, 'COVER_TOO_LARGE'));
    }
    if (error || !request.file) {
      return next(new ApiError('Send one image in the cover field.', 400, 'INVALID_COVER_UPLOAD'));
    }
    next();
  }

  parseCover(request, response, finishUpload);
}

// Restrict updates to admins and serve saved images for catalogue readers.
function createCoverRoutes({ adminUserModel, coverService }) {
  const router = express.Router();
  const controller = createCoverController(coverService);
  const requireAdmin = createAdminAuthMiddleware({
    AdminUserModel: adminUserModel, roles: ['editor', 'super_admin'],
  });
  router.post('/admin/dramas/:id/cover', requireAdmin, validateAdminParams(idParamsSchema),
    receiveCover, controller.uploadCover);
  router.post('/admin/dramas/:id/featured-cover', requireAdmin, validateAdminParams(idParamsSchema),
    receiveCover, controller.uploadFeaturedCover);
  router.get('/covers/:filename', controller.getCover);
  return router;
}

module.exports = { createCoverRoutes };
