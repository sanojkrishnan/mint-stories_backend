/** Represents a safe, expected HTTP error for the API response. */
class ApiError extends Error {
  /** Creates an HTTP error with a status code and stable error code. */
  constructor(message, statusCode = 500, code = 'INTERNAL_ERROR') {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

/** Forwards unmatched requests to the global error handler. */
function notFoundHandler(_request, _response, next) {
  next(new ApiError('Route not found.', 404, 'NOT_FOUND'));
}

/** Sends API errors without disclosing unexpected internal error details. */
function globalErrorHandler(error, _request, response, _next) {
  response.locals.diagnostic = require('../services/activityLog.service').diagnostic(error);
  if (error?.type === 'entity.too.large' || error?.type === 'encoding.unsupported') {
    return response.status(error.status).json({
      success: false, code: 'INVALID_BODY', message: 'Request body is too large or compressed.',
    });
  }

  if (error instanceof ApiError) {
    response.status(error.statusCode).json({
      success: false,
      message: error.message,
      code: error.code,
    });
    return;
  }

  if (error && error.code === 11000) {
    response.status(409).json({
      success: false,
      message: 'A record with those details already exists.',
      code: 'CONFLICT',
    });
    return;
  }

  if (error instanceof SyntaxError && error.status === 400) {
    response.status(400).json({
      success: false,
      message: 'Request body contains invalid JSON.',
      code: 'INVALID_JSON',
    });
    return;
  }

  console.error(`Unhandled request error: ${error && error.name ? error.name : 'Error'}`);
  response.status(500).json({
    success: false,
    message: 'An unexpected error occurred.',
    code: 'INTERNAL_ERROR',
  });
}

module.exports = { ApiError, globalErrorHandler, notFoundHandler };
