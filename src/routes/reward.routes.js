const express = require('express');
const Joi = require('joi');
const { createAdminAuthMiddleware } = require('../middleware/adminAuth.middleware');
const { createAuthMiddleware } = require('../middleware/auth.middleware');
const registered = require('../middleware/registered');
const { validateUserBody, validateUserParams } = require('../validators/user.validator');
const { handle, verify, purchase } = require('../controllers/reward.controller');

const identifier = Joi.string().hex().length(24).lowercase().required();
const coins = Joi.number().integer().min(1).max(1000000);

// Restrict payouts to provider callbacks and super admin decisions.
module.exports = function rewardRoutes(userModel, AdminUserModel) {
  const router = express.Router();
  const viewer = [createAuthMiddleware({ userModel }), registered];
  const admin = createAdminAuthMiddleware({ AdminUserModel, roles: ['super_admin'] });
  router.post('/rewards/purchases', purchase);
  router.get('/rewards/verify', verify);
  router.get('/rewards/series/:id/access', createAuthMiddleware({ userModel }),
    validateUserParams(Joi.object({ id: identifier })), handle('episodeAccess'));
  router.get('/rewards/vip', createAuthMiddleware({ userModel }), handle('vipOffers'));
  router.get('/rewards', viewer, handle('list'));
  router.post('/rewards/checkin', viewer, handle('checkin'));
  router.post('/rewards/unlock', viewer, validateUserBody(Joi.object({ episodeId: identifier })), handle('unlock'));
  router.post('/rewards/claim', viewer, validateUserBody(Joi.object({
    taskId: identifier, proof: Joi.string().trim().max(300).required(),
  })), handle('submit'));
  router.get('/admin/rewards', admin, handle('dashboard'));
  router.post('/admin/rewards/tasks', admin, validateUserBody(Joi.object({
    title: Joi.string().trim().max(100).required(), kind: Joi.string().valid('manual', 'ad').required(),
    url: Joi.string().uri({ scheme: ['https'] }).max(500), coins: coins.required(),
  })), handle('create'));
  router.patch('/admin/rewards/tasks/:id', admin, validateUserParams(Joi.object({ id: identifier })),
    validateUserBody(Joi.object({ coins, active: Joi.boolean() }).min(1)), handle('edit'));
  router.post('/admin/rewards/review', admin, validateUserBody(Joi.object({
    claimId: identifier, approve: Joi.boolean().required(),
  })), handle('review'));
  return router;
};
