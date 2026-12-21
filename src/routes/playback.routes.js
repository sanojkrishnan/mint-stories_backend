const express = require('express');
const { createAuthMiddleware } = require('../middleware/auth.middleware');
const Joi = require('joi');
const { createPlaybackController } = require('../controllers/playback.controller');
const { validateParams } = require('../validators/catalogue.validator');
const { createPlaybackService } = require('../services/playback.service');
const Episode = require('../models/Episode');
const { validateQuery } = require('../validators/catalogue.validator');

const { validateUserBody } = require('../validators/user.validator');
const { qualities } = require('../config/videoQuality');
const qualityBody = Joi.object({ quality: Joi.string().valid('auto', ...qualities).required() }).unknown(false);

const playParamsSchema = Joi.object({
  episodeId: Joi.string().pattern(/^[a-fA-F0-9]{24}$/).required(),
}).unknown(false);
const streamParamsSchema = Joi.object({
  episodeId: Joi.string().pattern(/^[a-fA-F0-9]{24}$/).required(),
  asset: Joi.alternatives().try(Joi.string(), Joi.array().items(Joi.string())).required(),
}).unknown(false);
const signatureQuerySchema = Joi.object({
  vip: Joi.string().valid('1'),
  expires: Joi.number().integer().positive().required(),
  signature: Joi.string().pattern(/^[A-Za-z0-9_-]{43}$/).required(),
}).unknown(false);

/** Creates viewer-authenticated playback and signed stream routes with injectable storage and episode model. */
function createPlaybackRoutes({ playbackService = createPlaybackService({ EpisodeModel: Episode }), userModel } = {}) {
  const router = express.Router();
  const controller = createPlaybackController(playbackService);

  router.put('/episodes/:episodeId/quality', createAuthMiddleware({ userModel }),
    validateParams(playParamsSchema), validateUserBody(qualityBody), controller.setSeriesQuality);
  router.get('/episodes/:episodeId/play', validateParams(playParamsSchema),
    createAuthMiddleware({ userModel }), controller.getPlayUrl);
  router.get(
    '/episodes/:episodeId/stream/*asset',
    validateParams(streamParamsSchema),
    validateQuery(signatureQuerySchema),
    controller.streamAsset,
  );

  return router;
}

module.exports = { createPlaybackRoutes, playParamsSchema, streamParamsSchema, signatureQuerySchema };
