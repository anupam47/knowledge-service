import { Router } from 'express';
import type { RuntimeState } from '../shared/runtime-state.js';

export function createReadinessRouter(service: string, runtime: RuntimeState): Router {
  const router = Router();

  router.get('/ready', (_request, response) => {
    const ready = runtime.isAcceptingTraffic();

    response.setHeader('Cache-Control', 'no-store');
    response.status(ready ? 200 : 503).json({
      success: ready,
      service,
      status: ready ? 'ready' : 'not_ready',
      checks: {
        http: ready ? 'accepting_traffic' : 'not_accepting_traffic',
      },
    });
  });

  return router;
}
