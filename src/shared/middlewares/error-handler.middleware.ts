import type { ErrorRequestHandler } from 'express';
import type { Logger } from 'pino';
import { AppError } from '../errors/app-error.js';
import { safeErrorDetails } from '../logger/safe-error-details.js';

export function createErrorHandler(logger: Logger): ErrorRequestHandler {
  return (error: unknown, request, response, next): void => {
    if (response.headersSent) {
      next(error);
      return;
    }

    response.setHeader('Cache-Control', 'no-store');

    const requestId = typeof request.id === 'string' ? request.id : null;

    if (
      error instanceof AppError &&
      Number.isInteger(error.statusCode) &&
      error.statusCode >= 400 &&
      error.statusCode <= 599
    ) {
      if (error.statusCode >= 500) {
        logger.error(
          {
            event: 'application_error',
            requestId,
            statusCode: error.statusCode,
            error: { name: 'AppError', code: error.code },
          },
          'Application error',
        );
      }

      response.status(error.statusCode).json({
        success: false,
        error: {
          code: error.code,
          message: error.message,
        },
      });
      return;
    }

    if (error instanceof Error && 'type' in error) {
      if (error.type === 'entity.parse.failed') {
        response.status(400).json({
          success: false,
          error: {
            code: 'INVALID_JSON',
            message: 'Request body contains invalid JSON',
          },
        });
        return;
      }

      if (error.type === 'entity.too.large') {
        response.status(413).json({
          success: false,
          error: {
            code: 'PAYLOAD_TOO_LARGE',
            message: 'Request body exceeds the allowed size',
          },
        });
        return;
      }

      if (error.type === 'encoding.unsupported' || error.type === 'charset.unsupported') {
        response.status(415).json({
          success: false,
          error: {
            code: 'UNSUPPORTED_MEDIA_ENCODING',
            message: 'Unsupported request encoding',
          },
        });
        return;
      }
    }

    logger.error(
      {
        event: 'unhandled_application_error',
        requestId,
        error: safeErrorDetails(error),
      },
      'Unhandled application error',
    );

    response.status(500).json({
      success: false,
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'An unexpected error occurred',
      },
    });
  };
}
