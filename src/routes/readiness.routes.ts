import { Router } from 'express';

import type { DatabaseReadiness } from '../shared/health/database-readiness.js';
import type { RuntimeState } from '../shared/runtime-state.js';

type PostgresReadinessStatus = 'connected' | 'unavailable' | 'not_checked';

export function createReadinessRouter(
  service: string,
  runtime: RuntimeState,
  databaseReadiness: DatabaseReadiness,
): Router {
  const router = Router();

  router.get('/ready', async (_request, response) => {
    response.setHeader('Cache-Control', 'no-store');

    let postgresStatus: PostgresReadinessStatus = 'not_checked';

    if (runtime.isAcceptingTraffic()) {
      try {
        const reachable = await databaseReadiness.check();

        postgresStatus = reachable ? 'connected' : 'unavailable';
      } catch {
        postgresStatus = 'unavailable';
      }
    }

    const acceptingTraffic = runtime.isAcceptingTraffic();

    const ready = acceptingTraffic && postgresStatus === 'connected';

    response.status(ready ? 200 : 503).json({
      success: ready,
      service,
      status: ready ? 'ready' : 'not_ready',
      checks: {
        http: acceptingTraffic ? 'accepting_traffic' : 'not_accepting_traffic',
        postgresql: postgresStatus,
      },
    });
  });

  return router;
}
