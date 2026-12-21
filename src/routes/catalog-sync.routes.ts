import { requireAuthContext } from '../shared/authorization/auth-context.js';
import { randomUUID } from 'node:crypto';

import { Router } from 'express';

import type { CatalogSyncRequestService } from '../modules/knowledge/ingestion/catalog-sync-request.service.js';

import { AppError } from '../shared/errors/app-error.js';

import {
  createAuthenticateMiddleware,
  type AuthValidator,
} from '../shared/middlewares/authenticate.middleware.js';

import { createAuthorizeRolesMiddleware } from '../shared/middlewares/authorize-roles.middleware.js';

function disabled(): AppError {
  return new AppError(
    'CATALOG_SYNC_DISABLED',
    503,
    'Asynchronous catalogue synchronization is not enabled',
  );
}

export function createCatalogSyncRouter(
  authValidator: AuthValidator,
  service?: Pick<CatalogSyncRequestService, 'submit' | 'getById' | 'attempts' | 'replay'>,
): Router {
  const router = Router();

  const authenticate = createAuthenticateMiddleware(authValidator);

  const authorize = createAuthorizeRolesMiddleware('admin', 'superadmin');

  router.post('/catalog/sync', authenticate, authorize, (request, response, next): void => {
    if (!service) {
      next(disabled());

      return;
    }

    const body: unknown = request.body;

    const correlationId =
      typeof request.id === 'string' && request.id.length > 0 && request.id.length <= 128
        ? request.id
        : randomUUID();

    void service
      .submit(body, correlationId)
      .then((job) => {
        response.setHeader('Cache-Control', 'no-store');

        response.status(202).json({
          success: true,
          data: {
            jobId: job.id,
            status: job.status,
          },
        });
      })
      .catch((error: unknown) => {
        next(error);
      });
  });

  router.get('/jobs/:id', authenticate, authorize, (request, response, next): void => {
    if (!service) {
      next(disabled());

      return;
    }

    const id = request.params.id;

    if (typeof id !== 'string') {
      next(
        new AppError(
          'CATALOG_SYNC_INVALID_JOB_ID',
          400,
          'Invalid catalogue synchronization job identifier',
        ),
      );

      return;
    }

    void service
      .getById(id)
      .then((job) => {
        response.setHeader('Cache-Control', 'no-store');

        response.status(200).json({
          success: true,
          data: job,
        });
      })
      .catch((error: unknown) => {
        next(error);
      });
  });

  router.get('/jobs/:id/attempts', authenticate, authorize, (request, response, next): void => {
    if (!service) {
      next(disabled());
      return;
    }
    const id = request.params.id;
    if (typeof id !== 'string') {
      next(new AppError('CATALOG_SYNC_INVALID_JOB_ID', 400, 'Invalid job identifier'));
      return;
    }
    void service
      .attempts(id)
      .then((attempts) => {
        response.setHeader('Cache-Control', 'no-store');
        response.status(200).json({ success: true, data: attempts });
      })
      .catch((error: unknown) => {
        next(error);
      });
  });

  router.post('/jobs/:id/replay', authenticate, authorize, (request, response, next): void => {
    if (!service) {
      next(disabled());
      return;
    }
    const actor = requireAuthContext(request);
    const id = request.params.id;
    if (typeof id !== 'string') {
      next(new AppError('CATALOG_SYNC_INVALID_JOB_ID', 400, 'Invalid job identifier'));
      return;
    }
    void service
      .replay(id, actor.userId, randomUUID())
      .then((job) => {
        response.setHeader('Cache-Control', 'no-store');
        response.status(202).json({ success: true, data: { jobId: job.id, status: job.status } });
      })
      .catch((error: unknown) => {
        next(error);
      });
  });

  return router;
}
