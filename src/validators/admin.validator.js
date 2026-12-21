const { DEFAULT_PAGE_SIZE } = require('../config/policy');
const Joi = require('joi');
const { ApiError } = require('../middleware/errorHandler');

const objectId = Joi.string().pattern(/^[a-fA-F0-9]{24}$/);
const loginBodySchema = Joi.object({
  email: Joi.string().trim().email().max(254).required(),
  password: Joi.string().min(1).max(256).required(),
}).unknown(false);
const pageQuerySchema = Joi.object({
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(DEFAULT_PAGE_SIZE),
}).unknown(false);
const idParamsSchema = Joi.object({ id: objectId.required() }).unknown(false);
const dramaBodySchema = Joi.object({
  title: Joi.string().trim().min(1).max(200),
  synopsis: Joi.string().allow('').max(10000),
  coverUrl: Joi.string().valid(''),
  categoryIds: Joi.array().items(objectId).unique(),
  tags: Joi.array().items(Joi.string().trim().min(1).max(60)).unique(),
  language: Joi.string().trim().max(40),
  totalEpisodes: Joi.number().integer().min(0),
  status: Joi.string().valid('draft', 'published', 'hidden'),
  publishedAt: Joi.date().allow(null),
}).min(1).unknown(false);
const episodeBodySchema = Joi.object({
  dramaId: objectId,
  episodeNumber: Joi.number().integer().min(1),
  title: Joi.string().trim().max(200).allow(''),
  thumbnailUrl: Joi.string().valid(''),
  durationSeconds: Joi.number().integer().min(0),
  isFree: Joi.boolean(),
  status: Joi.string().valid('processing', 'hidden'),
}).min(1).unknown(false);
const categoryBodySchema = Joi.object({
  name: Joi.string().trim().min(1).max(100),
  slug: Joi.string().trim().lowercase().pattern(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(120),
  sortOrder: Joi.number().integer().min(0),
  isActive: Joi.boolean(),
}).min(1).unknown(false);

/** Validates a body and stores Joi-coerced values on the request. */
function validateAdminBody(schema, requiredFields = []) {
  /** Rejects invalid admin request bodies with a stable validation response. */
  function validateBody(request, _response, next) {
    const candidate = request.body === undefined ? {} : request.body;
    const { error, value } = schema.validate(candidate, {
      abortEarly: false,
      convert: true,
      stripUnknown: false,
    });

    const validObject = candidate && typeof candidate === 'object' && !Array.isArray(candidate);
    const missingRequired = !validObject || requiredFields.some((field) => candidate[field] === undefined);

    if (error || missingRequired) {
      next(new ApiError('Request body is invalid.', 400, 'VALIDATION_ERROR'));
      return;
    }

    request.validatedBody = value;
    next();
  }

  return validateBody;
}

/** Validates admin path parameters and stores the converted values. */
function validateAdminParams(schema) {
  /** Rejects invalid admin path parameters. */
  function validateParams(request, _response, next) {
    const { error, value } = schema.validate(request.params, { abortEarly: false, convert: true });

    if (error) {
      next(new ApiError('Path parameters are invalid.', 400, 'VALIDATION_ERROR'));
      return;
    }

    request.validatedParams = value;
    next();
  }

  return validateParams;
}

/** Validates admin pagination query values and stores the converted values. */
function validateAdminQuery(schema) {
  /** Rejects invalid admin query parameters. */
  function validateQuery(request, _response, next) {
    const { error, value } = schema.validate(request.query, { abortEarly: false, convert: true });

    if (error) {
      next(new ApiError('Query parameters are invalid.', 400, 'VALIDATION_ERROR'));
      return;
    }

    request.validatedQuery = value;
    next();
  }

  return validateQuery;
}

module.exports = {
  categoryBodySchema,
  dramaBodySchema,
  episodeBodySchema,
  idParamsSchema,
  loginBodySchema,
  pageQuerySchema,
  validateAdminBody,
  validateAdminParams,
  validateAdminQuery,
};
