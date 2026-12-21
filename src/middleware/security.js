const { requestWindowMs, requestLimits } = require('../config/policy');
const { rateLimit } = require('express-rate-limit');

// Apply a per-client budget before expensive account and credential operations.
function requestLimit(limit) {
  return rateLimit({
    limit, windowMs: requestWindowMs, standardHeaders: 'draft-7', legacyHeaders: false,
    message: { success: false, code: 'RATE_LIMIT', message: 'Too many requests. Try again later.' },
  });
}

// Keep private API responses out of caches and require TLS at the production ingress.
function installSecurity(app, environment) {
  const production = environment.nodeEnv === 'production';
  if (production) app.set('trust proxy', environment.trustedProxies);
  // Public artwork handlers explicitly opt into caching.
  app.use((request, response, next) => {
    response.set('Cache-Control', 'private, no-store');
    if (production && !request.secure && request.path !== '/api/v1/health') {
      return response.status(403).json({ success: false, code: 'HTTPS_REQUIRED', message: 'HTTPS required.' });
    }
    next();
  });
  if (production) app.use('/api/v1', requestLimit(requestLimits.api));
}

module.exports = { requestLimit, installSecurity };
