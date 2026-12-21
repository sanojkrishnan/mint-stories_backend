const express = require('express');
const { DEFAULT_PAGE_SIZE } = require('../config/policy');
const Joi = require('joi');
const { createAdminAuthMiddleware } = require('../middleware/adminAuth.middleware');
const { validateQuery, validateParams, dramaIdParamsSchema } = require('../validators/catalogue.validator');
const { analyticsHandler } = require('../controllers/adminAnalytics.controller');

const date = Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/);
const query = Joi.object({
  from: date,
  to: date,
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(DEFAULT_PAGE_SIZE),
}).and('from', 'to');

// Protect all reports with the separate admin token and current role.
function createAdminAnalyticsRoutes(adminUserModel) {
  const router = express.Router();
  router.use(createAdminAuthMiddleware({ AdminUserModel: adminUserModel, roles: ['editor', 'super_admin'] }));
  router.use(validateQuery(query));
  router.get('/overview', analyticsHandler('overview'));
  router.get('/daily-active-users', analyticsHandler('daily'));
  router.get('/dramas', analyticsHandler('dramas'));
  router.get('/categories', analyticsHandler('categories'));
  router.get('/dramas/:dramaId/summary', validateParams(dramaIdParamsSchema), analyticsHandler('summary'));
  router.get('/dramas/:dramaId/episodes', validateParams(dramaIdParamsSchema), analyticsHandler('episodes'));
  router.get('/dramas/:dramaId/funnel', validateParams(dramaIdParamsSchema), analyticsHandler('funnel'));
  return router;
}

module.exports = { createAdminAnalyticsRoutes };
