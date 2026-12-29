import { isOperationCancelledError } from '../utils/operationRegistry.js';

export function notFoundHandler(req, res) {
  res.status(404).json({
    success: false,
    code: 'NOT_FOUND',
    message: `Route not found: ${req.method} ${req.originalUrl}`,
  });
}

export function errorHandler(err, req, res, _next) {
  if (res.headersSent) {
    return;
  }

  const cancelled = isOperationCancelledError(err);
  const statusCode = cancelled ? 499 : err.statusCode || 500;
  const code = cancelled ? 'OPERATION_CANCELLED' : err.code || 'INTERNAL_SERVER_ERROR';

  if (statusCode >= 500) {
    console.error('[Deploy Studio API Error]', err);
  }

  res.status(statusCode).json({
    success: false,
    code,
    message: err.message || 'An unexpected server error occurred.',
  });
}
