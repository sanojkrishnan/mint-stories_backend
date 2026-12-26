const { DEFAULT_PAGE_SIZE } = require('../config/policy');
const Joi = require('joi');
const { ApiError } = require('../middleware/errorHandler');

const profileUpdateBodySchema = Joi.object({
  displayName: Joi.string().trim().min(1).max(80),
  avatarUrl: Joi.string().trim().max(2048).allow(null),
}).min(1).unknown(false);
const favoriteListQuerySchema = Joi.object({
  includeStories: Joi.boolean(),
  dramaId: Joi.string().hex().length(24),
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(DEFAULT_PAGE_SIZE),
}).unknown(false);
const historyListQuerySchema = Joi.object({
  includeThumbnail: Joi.boolean(),
  includeStories: Joi.boolean(),
  dramaId: Joi.string().hex().length(24),
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(DEFAULT_PAGE_SIZE),
}).unknown(false);
const historyUpdateBodySchema = Joi.object({
  dramaId: Joi.string().pattern(/^[a-fA-F0-9]{24}$/).required(),
  lastEpisodeNumber: Joi.number().integer().min(1).required(),
  positionSeconds: Joi.number().min(0).required(),
}).unknown(false);
const dramaIdParamsSchema = Joi.object({
  dramaId: Joi.string().pattern(/^[a-fA-F0-9]{24}$/).required(),
}).unknown(false);

/** Validates a user-operation request body and stores converted fields. */
function validateUserBody(schema) {
  /** Rejects invalid user request bodies with a stable validation response. */
  function validateBody(request, _response, next) {
    const { error, value } = schema.validate(request.body === undefined ? {} : request.body, {
      abortEarly: false,
      convert: true,
      stripUnknown: false,
    });

    if (error) {
      next(new ApiError('Request body is invalid.', 400, 'VALIDATION_ERROR'));
      return;
    }

    request.validatedBody = value;
    next();
  }

  return validateBody;
}

/** Validates user-list query parameters and stores the converted values. */
function validateUserQuery(schema) {
  /** Rejects invalid user-list query parameters. */
  function validateQuery(request, _response, next) {
    const { error, value } = schema.validate(request.query, {
      abortEarly: false,
      convert: true,
      stripUnknown: false,
    });

    if (error) {
      next(new ApiError('Query parameters are invalid.', 400, 'VALIDATION_ERROR'));
      return;
    }

    request.validatedQuery = value;
    next();
  }

  return validateQuery;
}

/** Validates user-operation path parameters and stores converted values. */
function validateUserParams(schema) {
  /** Rejects invalid user-operation path parameters. */
  function validateParams(request, _response, next) {
    const { error, value } = schema.validate(request.params, {
      abortEarly: false,
      convert: true,
      stripUnknown: false,
    });

    if (error) {
      next(new ApiError('Path parameters are invalid.', 400, 'VALIDATION_ERROR'));
      return;
    }

    request.validatedParams = value;
    next();
  }

  return validateParams;
}

module.exports = {
  favoriteListQuerySchema,
  historyListQuerySchema,
  historyUpdateBodySchema,
  dramaIdParamsSchema,
  profileUpdateBodySchema,
  validateUserBody,
  validateUserQuery,
  validateUserParams,
};
