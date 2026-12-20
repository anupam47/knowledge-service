import type { Request } from 'express';

import type { AuthContext } from '../../integrations/auth/auth.contract.js';

import { AppError } from '../errors/app-error.js';

import { requireAuthContext } from './auth-context.js';

export function requireResourceOwner(
  request: Pick<Request, 'authContext'>,
  resourceOwnerId: string,
): AuthContext {
  const context = requireAuthContext(request);

  if (context.userId !== resourceOwnerId) {
    throw new AppError('RESOURCE_NOT_FOUND', 404, 'Resource not found');
  }

  return context;
}
