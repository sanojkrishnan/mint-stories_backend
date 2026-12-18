const Joi = require('joi');

const schema = Joi.object({
  SMTP_HOST: Joi.string().trim().hostname().required(),
  SMTP_PORT: Joi.number().integer().min(1).max(65535).default(587),
  SMTP_USER: Joi.string().trim().required(),
  SMTP_PASS: Joi.string().required(),
  SMTP_FROM: Joi.string().trim().email().required(),
}).unknown(true);

// Keep the development console fallback only for an entirely unconfigured sender.
function smtpSettings(config) {
  if (config.NODE_ENV !== 'production' &&
      ![config.SMTP_HOST, config.SMTP_USER, config.SMTP_PASS, config.SMTP_FROM].some(Boolean)) return null;
  const { value, error } = schema.validate(config, { abortEarly: false });
  if (error) {
    const names = error.details.map(detail => detail.path[0]);
    throw new Error('Check email configuration for ' + names.join(', '));
  }
  return {
    from: value.SMTP_FROM,
    transport: {
      host: value.SMTP_HOST, port: value.SMTP_PORT,
      secure: value.SMTP_PORT === 465, requireTLS: value.SMTP_PORT !== 465,
      auth: { user: value.SMTP_USER, pass: value.SMTP_PASS },
      connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 10000,
      disableFileAccess: true, disableUrlAccess: true,
    },
  };
}

module.exports = { smtpSettings };
