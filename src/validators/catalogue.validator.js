const { DEFAULT_PAGE_SIZE } = require('../config/policy');
const Joi = require('joi');
const { ApiError } = require('../middleware/errorHandler');

const paginationFields = {
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(50).default(DEFAULT_PAGE_SIZE),
};

const homeQuerySchema = Joi.object({
  limit: Joi.number().integer().min(1).max(50).default(DEFAULT_PAGE_SIZE),
}).unknown(false);
const categoryListQuerySchema = Joi.object({ ...paginationFields }).unknown(false);
const episodeListQuerySchema = Joi.object({
  ...paginationFields,
  fromNumber: Joi.number().integer().min(1),
}).unknown(false);
const dramaListQuerySchema = Joi.object({
  ...paginationFields,
  section: Joi.string().valid('featured', 'new'),
  category: Joi.string().trim().max(100),
  tag: Joi.string().trim().max(100),
}).unknown(false);
const searchQuerySchema = Joi.object({
  ...paginationFields,
  q: Joi.string().trim().min(1).max(100).required(),
}).unknown(false);
const dramaIdParamsSchema = Joi.object({
  dramaId: Joi.string().pattern(/^[a-fA-F0-9]{24}$/).required(),
}).unknown(false);

/** Validates query parameters and stores the converted result on the request. */
function validateQuery(schema) {
  /** Rejects an invalid query with a stable API validation error. */
  function validateRequestQuery(request, _response, next) {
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

  return validateRequestQuery;
}

/** Validates route parameters and stores the converted result on the request. */
function validateParams(schema) {
  /** Rejects invalid path parameters with a stable API validation error. */
  function validateRequestParams(request, _response, next) {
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

  return validateRequestParams;
}

module.exports = {
  dramaIdParamsSchema,
  categoryListQuerySchema,
  dramaListQuerySchema,
  episodeListQuerySchema,
  homeQuerySchema,
  searchQuerySchema,
  validateParams,
  validateQuery,
};
