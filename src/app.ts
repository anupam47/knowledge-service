import express, { type Express } from 'express';
import type { Logger } from 'pino';

import type { Environment } from './config/env.js';

import { createApiRouter } from './routes/index.js';

import { NotFoundError } from './shared/errors/app-error.js';
import type { DatabaseReadiness } from './shared/health/database-readiness.js';

import { createHttpLogger } from './shared/logger/http-logger.js';
import { createLogger } from './shared/logger/logger.js';

import { createErrorHandler } from './shared/middlewares/error-handler.middleware.js';
import { createSecurityMiddleware } from './shared/middlewares/security.middleware.js';

import type { RuntimeState } from './shared/runtime-state.js';

export function createApp(
  env: Environment,
  runtime: RuntimeState,
  version: string,
  logger: Logger = createLogger(env),
  databaseReadiness: DatabaseReadiness,
): Express {
  const app = express();

  app.disable('x-powered-by');

  // Attach first: include preflight, parser errors and non-existent routes.
  app.use(createHttpLogger(logger));
  app.use(...createSecurityMiddleware(env));
  app.use(express.json({ limit: '100kb' }));

  app.use(createApiRouter(env, runtime, version, databaseReadiness));

  app.use((_request, _response, next) => {
    next(new NotFoundError());
  });

  app.use(createErrorHandler(logger));

  return app;
}
