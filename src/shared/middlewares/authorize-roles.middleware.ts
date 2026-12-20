import type { RequestHandler } from 'express';

import { requireAuthContext } from '../authorization/auth-context.js';

import { accessDenied, createRequiredNames } from '../authorization/authorization-policy.js';

export function createAuthorizeRolesMiddleware(...allowedRoles: string[]): RequestHandler {
  const policy = createRequiredNames(allowedRoles);

  return (request, _response, next): void => {
    try {
      const context = requireAuthContext(request);

      if (!policy.has(context.role)) {
        throw accessDenied();
      }

      next();
    } catch (error: unknown) {
      next(error);
    }
  };
}
