const express = require('express');
const { DEFAULT_PAGE_SIZE } = require('../config/policy');
const Joi = require('joi');
const { createAdminAuthMiddleware } = require('../middleware/adminAuth.middleware');
const { validateQuery } = require('../validators/catalogue.validator');
const { validateAdminBody } = require('../validators/admin.validator');
const controller = require('../controllers/earnings.controller');

const day = Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/);
const id = Joi.string().hex().length(24);
const query = Joi.object({
  from: day, to: day, page: Joi.number().integer().min(1).max(1000000).default(1),
  limit: Joi.number().integer().min(1).max(100).default(DEFAULT_PAGE_SIZE),
}).and('from', 'to');
const entry = Joi.object({
  day: day.required(), episodeId: id.allow(null).required(),
  amountMinor: Joi.number().integer().min(-1e10).max(1e10).required(),
  impressions: Joi.number().integer().min(0).max(1e10).required(),
});

// Protect every financial report and reconciliation operation.
module.exports = function earningsRoutes(AdminUserModel) {
  const router = express.Router();
  router.use(createAdminAuthMiddleware({ AdminUserModel, roles: ['super_admin'] }));
  // Keep financial data out of shared and browser caches.
  router.use((_request, response, next) => {
    response.set('Cache-Control', 'private, no-store');
    next();
  });
  router.get('/', validateQuery(query), controller.overview);
  router.get('/ads', validateQuery(query.keys({ dramaId: id })), controller.ads);
  router.put('/ads', validateAdminBody(entry), controller.save);
  return router;
};
