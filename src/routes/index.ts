import { Router } from 'express';
import type { Environment } from '../config/env.js';
import type { RuntimeState } from '../shared/runtime-state.js';
import { createHealthRouter } from './health.routes.js';
import { createReadinessRouter } from './readiness.routes.js';
import { createVersionRouter } from './version.routes.js';

export function createApiRouter(env: Environment, runtime: RuntimeState, version: string): Router {
  const router = Router();

  router.use(createHealthRouter(env.SERVICE_NAME));
  router.use(createReadinessRouter(env.SERVICE_NAME, runtime));
  router.use(createVersionRouter(env, version));

  return router;
}
