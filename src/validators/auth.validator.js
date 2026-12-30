const Joi = require('joi');
const { ApiError } = require('../middleware/errorHandler');

const guestBodySchema = Joi.object({ installationId: Joi.string().guid({ version: 'uuidv4' }) }).unknown(false);
const refreshBodySchema = Joi.object({
  refreshToken: Joi.string().min(40).max(100).required(),
}).unknown(false);
/** Validates a request body against a Joi schema before the route controller runs. */
function validateBody(schema) {
  /** Rejects invalid JSON body shapes with a stable API error. */
  function validateRequestBody(request, _response, next) {
    const { error, value } = schema.validate(request.body === undefined ? {} : request.body, {
      abortEarly: false,
      convert: true,
      stripUnknown: false,
    });

    if (error) {
      next(new ApiError('Request body is invalid.', 400, 'VALIDATION_ERROR'));
      return;
    }

    request.body = value;
    next();
  }

  return validateRequestBody;
}

module.exports = {
  socialBody: Joi.object({
    provider: Joi.string().valid('google', 'facebook').required(),
    token: Joi.string().max(8192).required(),
  }).required(),
  guestBodySchema,
  refreshBodySchema,
  validateBody,
};
