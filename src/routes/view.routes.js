const express = require('express');
const Joi = require('joi');
const { createAuthMiddleware } = require('../middleware/auth.middleware');
const { ApiError } = require('../middleware/errorHandler');
const { reportView } = require('../controllers/view.controller');

const sample = Joi.object({
  playbackId: Joi.string().uuid().required(),
  activeSeconds: Joi.number().min(0).max(86400).required(),
  ranges: Joi.array().max(100).items(Joi.array().length(2).items(Joi.number().min(0).max(86400))),
  mediaSeconds: Joi.number().min(0).max(172800),
  uniqueSeconds: Joi.number().min(0).max(86400).required(),
}).strict().required();

// Bound per-account report volume within each server process.
function createViewRoutes({ userModel }) {
  const router = express.Router();
  const counts = new Map();
  let minute = 0;

  // Count invalid samples too and release all counters at the next minute.
  function checkSample(request, response, next) {
    const current = Math.floor(Date.now() / 60000);
    if (minute !== current) {
      counts.clear();
      minute = current;
    }
    const account = String(request.user._id);
    const count = (counts.get(account) || 0) + 1;
    counts.set(account, count);
    if (count > 30) throw new ApiError('Too many reports.', 429, 'RATE_LIMITED');
    if (request.get('DNT') === '1') return response.status(204).end();
    if (sample.validate(request.body).error) {
      throw new ApiError('Invalid view sample.', 400, 'INVALID_VIEW');
    }
    next();
  }

  router.post('/view', createAuthMiddleware({ userModel }), checkSample, reportView);
  return router;
}

module.exports = { createViewRoutes };
