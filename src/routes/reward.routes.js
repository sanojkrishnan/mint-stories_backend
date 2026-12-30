const { validateAdminQuery } = require('../validators/admin.validator');
const express = require('express');
const Joi = require('joi');
const { createAdminAuthMiddleware } = require('../middleware/adminAuth.middleware');
const { createAuthMiddleware } = require('../middleware/auth.middleware');
const { validateUserBody, validateUserParams } = require('../validators/user.validator');
const { handle, verify, purchase, episodeAccess } = require('../controllers/reward.controller');

const identifier = Joi.string().hex().length(24).lowercase().required();
const coins = Joi.number().integer().min(1).max(1000000);

const { products, welcome } = require('../services/purchase.service');
const queue = Joi.string().valid('video', 'follow', 'subscribe');

// Separate mobile completions from privileged settings and provider callbacks.
module.exports = function rewardRoutes(userModel, AdminUserModel) {
  const router = express.Router();
  const viewer = createAuthMiddleware({ userModel });
  const admin = createAdminAuthMiddleware({ AdminUserModel, roles: ['super_admin'] });
  router.post('/rewards/purchases', purchase);
  router.get('/rewards/verify', verify);
  router.get('/rewards/series/:id/access', createAuthMiddleware({ userModel }),
    validateUserParams(Joi.object({ id: identifier })), episodeAccess);
  router.get('/rewards/vip', createAuthMiddleware({ userModel }), handle('vipOffers'));
  router.get('/rewards', viewer, handle('list'));
  router.post('/rewards/checkin', viewer, handle('checkin'));
  router.post('/rewards/unlock', viewer, validateUserBody(Joi.object({ episodeId: identifier })), handle('unlock'));
  router.post('/rewards/collect', viewer, validateUserBody(Joi.object({ rewardId: identifier })), handle('collect'));
  router.post('/rewards/claim', viewer, validateUserBody(Joi.object({
    taskId: identifier, queue, opened: Joi.boolean().strict().valid(true).required(),
  })), handle('submit'));
  router.get('/admin/rewards', admin, validateAdminQuery(Joi.object({ q: Joi.string().trim().max(200) })), handle('dashboard'));
  router.post('/admin/rewards/tasks', admin, validateUserBody(Joi.object({
    title: Joi.string().trim().max(100).required(), kind: Joi.string().valid('manual', 'ad').required(),
    url: Joi.string().uri({ scheme: ['https'] }).max(500), coins: coins.required(),
  })), handle('create'));
  router.patch('/admin/rewards/tasks/:id', admin, validateUserParams(Joi.object({ id: identifier })),
    validateUserBody(Joi.object({ coins, active: Joi.boolean() }).min(1)), handle('edit'));
  router.post('/admin/rewards/queue', admin, validateUserBody(Joi.object({
    queue: queue.required(), coins: coins.required(), limit: Joi.number().integer().min(1).max(10).required(),
    urls: Joi.array().items(Joi.string().trim().uri({ scheme: ['https'] }).max(1000)).required(),
  })), handle('saveQueue'));
  router.post('/admin/rewards/remove-link', admin, validateUserBody(Joi.object({ id: identifier })), handle('removeLink'));
  const prices = Object.fromEntries([...products, welcome].map(product => [product.id, coins.required()]));
  router.post('/admin/rewards/prices', admin, validateUserBody(Joi.object(prices)), handle('savePrices'));
  return router;
};
