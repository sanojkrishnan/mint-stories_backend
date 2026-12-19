const Joi = require('joi');
const { ApiError } = require('../middleware/errorHandler');

const guestBodySchema = Joi.object({ installationId: Joi.string().guid({ version: 'uuidv4' }) }).unknown(false);
const refreshBodySchema = Joi.object({
  refreshToken: Joi.string().min(40).max(100).required(),
}).unknown(false);
const contact = {
  email: Joi.string().trim().lowercase().email().max(254),
  phone: Joi.string().trim().pattern(/^\+[1-9]\d{7,14}$/),
};
const password = Joi.string().max(128).required();
const newPassword = password.min(15).pattern(/\S/);
const otpConfirmBodySchema = Joi.object({
  ...contact, code: Joi.string().pattern(/^\d{6}$/).required(),
  purpose: Joi.string().valid('signup', 'reset').required(),
}).xor('email', 'phone').required();
// Existing clients can still complete an exchange in one request.
const verificationCode = Joi.string().pattern(/^(?:\d{6}|[a-f0-9]{64})$/).required();
const passwordBodies = {
  login: Joi.object({ ...contact, password }).xor('email', 'phone').required(),
  request: Joi.object(contact).xor('email', 'phone').required(),
  reset: Joi.object({ ...contact, code: verificationCode, newPassword })
    .xor('email', 'phone').required(),
  change: Joi.object({ currentPassword: password, newPassword }).required(),
};
const idToken = Joi.string().max(8192);
const otpRequestBodySchema = Joi.object(contact).xor('email', 'phone');
const otpVerifyBodySchema = Joi.object({
  ...contact, idToken, password: newPassword,
  displayName: Joi.string().trim().max(80).when('idToken', { is: Joi.exist(), then: Joi.forbidden() }),
  code: verificationCode,
}).xor('email', 'phone').unknown(false);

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
  passwordBodies,
  googleBody: Joi.object({ idToken: idToken.required() }),
  guestBodySchema,
  otpConfirmBodySchema,
  otpRequestBodySchema,
  otpVerifyBodySchema,
  refreshBodySchema,
  validateBody,
};
