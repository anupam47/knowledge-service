import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

import { parseEnv } from '../../src/config/env.js';

import type { AuthContext } from '../../src/integrations/auth/auth.contract.js';

import { AppError } from '../../src/shared/errors/app-error.js';

import { createLogger } from '../../src/shared/logger/logger.js';

import {
  createAuthenticateMiddleware,
  type AuthValidator,
} from '../../src/shared/middlewares/authenticate.middleware.js';

import { createErrorHandler } from '../../src/shared/middlewares/error-handler.middleware.js';

const validContext: AuthContext = {
  userId: 'user-001',
  sessionId: 'session-001',
  role: 'customer',
  permissions: ['read_products'],
  expiresAt: '2099-01-01T00:00:00.000Z',
};

function createTestApp() {
  const validateAccessToken = vi.fn<AuthValidator['validateAccessToken']>();

  const validator: AuthValidator = {
    validateAccessToken,
  };

  const app = express();

  app.get('/protected', createAuthenticateMiddleware(validator), (req, res) => {
    res.json({
      success: true,
      data: req.authContext,
    });
  });

  app.use(createErrorHandler(createLogger(parseEnv({ NODE_ENV: 'test' }))));

  return {
    app,
    validateAccessToken,
  };
}

describe('Authentication middleware', () => {
  it('rejects missing Authorization headers', async () => {
    const { app, validateAccessToken } = createTestApp();

    const response = await request(app).get('/protected');

    expect(response.status).toBe(401);

    expect(response.body).toEqual({
      success: false,
      error: {
        code: 'AUTH_REQUIRED',
        message: 'A valid Bearer access token is required',
      },
    });

    expect(validateAccessToken).not.toHaveBeenCalled();
  });

  it.each([
    'Basic token',
    'Bearer',
    'Bearer token1, Bearer token2',
    'Bearer first second',
    'Bearer abc=def',
  ])('rejects malformed authorization: %s', async (header) => {
    const { app, validateAccessToken } = createTestApp();

    const response = await request(app).get('/protected').set('Authorization', header);

    expect(response.status).toBe(401);
    expect(validateAccessToken).not.toHaveBeenCalled();
  });

  it('attaches verified authentication context', async () => {
    const { app, validateAccessToken } = createTestApp();

    validateAccessToken.mockResolvedValue(validContext);

    const response = await request(app).get('/protected').set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(200);

    expect(response.body).toEqual({
      success: true,
      data: validContext,
    });

    expect(validateAccessToken).toHaveBeenCalledExactlyOnceWith('test-token');
  });

  it('accepts the case-insensitive Bearer scheme', async () => {
    const { app, validateAccessToken } = createTestApp();

    validateAccessToken.mockResolvedValue(validContext);

    const response = await request(app).get('/protected').set('Authorization', 'bearer test-token');

    expect(response.status).toBe(200);
  });

  it.each([
    { code: 'AUTH_INVALID_TOKEN', status: 401 },
    { code: 'AUTH_SESSION_EXPIRED', status: 401 },
    { code: 'AUTH_FORBIDDEN', status: 403 },
    { code: 'AUTH_UPSTREAM_INVALID_RESPONSE', status: 502 },
    { code: 'AUTH_SERVICE_UNAVAILABLE', status: 503 },
    { code: 'AUTH_SERVICE_RATE_LIMITED', status: 503 },
    { code: 'AUTH_SERVICE_BUSY', status: 503 },
    { code: 'AUTH_SERVICE_TIMEOUT', status: 504 },
  ])('preserves safe authentication error $code', async ({ code, status }) => {
    const { app, validateAccessToken } = createTestApp();

    validateAccessToken.mockRejectedValue(new AppError(code, status, 'Authentication failed'));

    const response = await request(app).get('/protected').set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(status);

    expect(response.body).toEqual({
      success: false,
      error: {
        code,
        message: 'Authentication failed',
      },
    });

    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.text).not.toContain('test-token');
  });

  it('does not use an untrusted user ID from query parameters', async () => {
    const { app, validateAccessToken } = createTestApp();

    validateAccessToken.mockResolvedValue(validContext);

    const response = await request(app)
      .get('/protected?userId=another-user&role=superadmin')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(200);

    expect(response.body).toEqual({
      success: true,
      data: validContext,
    });
  });

  it('handles unexpected validator failures', async () => {
    const { app, validateAccessToken } = createTestApp();

    validateAccessToken.mockRejectedValue(new Error('Sensitive upstream details'));

    const response = await request(app).get('/protected').set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(500);
    expect(response.text).not.toContain('Sensitive upstream details');
    expect(response.text).not.toContain('test-token');
  });
});
