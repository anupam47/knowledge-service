import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';

import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { Logger } from 'pino';
import { pinoHttp } from 'pino-http';

export const REQUEST_ID_HEADER = 'X-Request-ID';

const knownMethods = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);

type RequestOutcome = 'success' | 'client_error' | 'server_error' | 'aborted';

function getRouteTemplate(request: Request): string {
  const route: unknown = request.route;

  if (
    typeof route === 'object' &&
    route !== null &&
    'path' in route &&
    typeof route.path === 'string'
  ) {
    // Only use the registered Express template, never a concrete URL or query.
    return route.path;
  }

  return 'unresolved';
}

function getOutcome(statusCode: number | null, aborted: boolean): RequestOutcome {
  if (aborted) {
    return 'aborted';
  }

  if (statusCode !== null && statusCode >= 500) {
    return 'server_error';
  }

  if (statusCode !== null && statusCode >= 400) {
    return 'client_error';
  }

  return 'success';
}

export function createHttpLogger(parentLogger: Logger): RequestHandler {
  const attachLogger = pinoHttp({
    logger: parentLogger,
    // Keep the existing Pino HTTP request-scoped logger, but do not allow
    // its default automatic request, response or raw error serialization.
    autoLogging: false,
    quietReqLogger: true,
    quietResLogger: true,
    customAttributeKeys: {
      reqId: 'requestId',
    },
    wrapSerializers: false,
    serializers: {
      req: () => '[OMITTED]',
      res: () => '[OMITTED]',
      err: () => '[OMITTED]',
    },
  });

  return (request: Request, response: Response, next: NextFunction): void => {
    const startedAt = performance.now();

    // Always generate the correlation ID on the server. An incoming header
    // is untrusted and must not become our request ID or enter our logs.
    const requestId = randomUUID();

    request.id = requestId;
    response.setHeader(REQUEST_ID_HEADER, requestId);

    attachLogger(request, response, () => {
      let logged = false;

      function logCompletion(aborted: boolean): void {
        if (logged) {
          return;
        }

        logged = true;
        response.off('finish', onFinish);
        response.off('close', onClose);

        const statusCode = response.headersSent ? response.statusCode : null;
        const outcome = getOutcome(statusCode, aborted);

        const fields = {
          event: 'http_request_completed',
          requestId,
          method: knownMethods.has(request.method) ? request.method : 'OTHER',
          route: getRouteTemplate(request),
          statusCode,
          durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
          outcome,
        };

        if (outcome === 'server_error') {
          parentLogger.error(fields, 'HTTP request completed');
        } else if (outcome === 'client_error' || outcome === 'aborted') {
          parentLogger.warn(fields, 'HTTP request completed');
        } else {
          parentLogger.info(fields, 'HTTP request completed');
        }
      }

      function onFinish(): void {
        logCompletion(false);
      }

      function onClose(): void {
        logCompletion(!response.writableFinished);
      }

      response.once('finish', onFinish);
      response.once('close', onClose);

      next();
    });
  };
}
