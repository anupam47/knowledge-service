import { Router } from 'express';

import { requireAuthContext } from '../shared/authorization/auth-context.js';

import {
  createAuthenticateMiddleware,
  type AuthValidator,
} from '../shared/middlewares/authenticate.middleware.js';

export function createAuthRouter(validator: AuthValidator): Router {
  const router = Router();

  router.get('/context', createAuthenticateMiddleware(validator), (request, response) => {
    const context = requireAuthContext(request);

    response.setHeader('Cache-Control', 'no-store');

    response.status(200).json({
      success: true,
      data: {
        userId: context.userId,
        role: context.role,
        permissions: context.permissions,
        expiresAt: context.expiresAt,
      },
    });
  });

  return router;
}
