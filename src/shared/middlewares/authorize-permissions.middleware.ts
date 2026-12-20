import type { RequestHandler } from 'express';

import { requireAuthContext } from '../authorization/auth-context.js';

import { accessDenied, createRequiredNames } from '../authorization/authorization-policy.js';

export function createAuthorizePermissionsMiddleware(
  ...requiredPermissions: string[]
): RequestHandler {
  const policy = createRequiredNames(requiredPermissions);

  return (request, _response, next): void => {
    try {
      const context = requireAuthContext(request);

      const grantedPermissions = new Set(context.permissions);

      for (const permission of policy) {
        if (!grantedPermissions.has(permission)) {
          throw accessDenied();
        }
      }

      next();
    } catch (error: unknown) {
      next(error);
    }
  };
}
