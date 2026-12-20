import { Router } from 'express';

import type { AuthValidator } from '../shared/middlewares/authenticate.middleware.js';
import { createAuthRouter } from './auth.routes.js';

import type { Environment } from '../config/env.js';
import type { DatabaseReadiness } from '../shared/health/database-readiness.js';
import type { RuntimeState } from '../shared/runtime-state.js';

import { createHealthRouter } from './health.routes.js';
import { createReadinessRouter } from './readiness.routes.js';
import { createVersionRouter } from './version.routes.js';

export function createApiRouter(
  env: Environment,
  runtime: RuntimeState,
  version: string,
  databaseReadiness: DatabaseReadiness,
  authValidator: AuthValidator,
): Router {
  const router = Router();

  router.use(createHealthRouter(env.SERVICE_NAME));

  router.use(createReadinessRouter(env.SERVICE_NAME, runtime, databaseReadiness));

  router.use(createVersionRouter(env, version));

  router.use('/api/v1/knowledge/auth', createAuthRouter(authValidator));

  return router;
}
