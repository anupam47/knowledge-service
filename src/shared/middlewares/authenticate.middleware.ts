import type { RequestHandler } from 'express';

import type { AuthContext } from '../../integrations/auth/auth.contract.js';

import { parseBearerAuthorization } from '../../integrations/auth/auth-token.js';

import { AppError } from '../errors/app-error.js';

export interface AuthValidator {
  validateAccessToken(accessToken: string): Promise<AuthContext>;
}

export function createAuthenticateMiddleware(validator: AuthValidator): RequestHandler {
  return (request, _response, next): void => {
    delete request.authContext;

    const authorizationHeaders = request.headersDistinct.authorization;

    if (authorizationHeaders?.length !== 1) {
      next(new AppError('AUTH_REQUIRED', 401, 'A valid Bearer access token is required'));
      return;
    }

    const token = parseBearerAuthorization(authorizationHeaders[0] ?? '');

    if (!token) {
      next(new AppError('AUTH_INVALID_TOKEN', 401, 'Invalid Bearer access token'));
      return;
    }

    void Promise.resolve()
      .then(() => validator.validateAccessToken(token))
      .then((context) => {
        request.authContext = context;
        next();
      })
      .catch((error: unknown) => {
        next(error);
      });
  };
}
