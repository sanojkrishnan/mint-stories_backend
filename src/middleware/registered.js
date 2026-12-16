const { ApiError } = require('./errorHandler');

// Require a verified account before changing engagement or rewards.
module.exports = function requireRegistration(request, response, next) {
  if (request.user?.type === 'registered') return next();
  next(new ApiError('Sign in to continue.', 403, 'SIGN_IN_REQUIRED'));
};
