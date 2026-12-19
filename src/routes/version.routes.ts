import { Router } from 'express';
import type { Environment } from '../config/env.js';

export function createVersionRouter(env: Environment, version: string): Router {
  const router = Router();

  router.get('/version', (_request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.status(200).json({
      service: env.SERVICE_NAME,
      version,
      environment: env.NODE_ENV,
      commit: env.RELEASE_COMMIT,
    });
  });

  return router;
}
