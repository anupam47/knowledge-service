import type { Request } from 'express';

import type { AuthContext } from '../../integrations/auth/auth.contract.js';

import { AppError } from '../errors/app-error.js';

export function requireAuthContext(request: Pick<Request, 'authContext'>): AuthContext {
  const context = request.authContext;

  if (!context) {
    throw new AppError('AUTH_REQUIRED', 401, 'Authentication is required');
  }

  const expiresAt = Date.parse(context.expiresAt);

  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
    throw new AppError('AUTH_SESSION_EXPIRED', 401, 'Authentication session has expired');
  }

  return context;
}
