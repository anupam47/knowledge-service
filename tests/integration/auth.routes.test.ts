import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

import { parseEnv } from '../../src/config/env.js';

import type { AuthContext } from '../../src/integrations/auth/auth.contract.js';

import { createAuthRouter } from '../../src/routes/auth.routes.js';

import { createLogger } from '../../src/shared/logger/logger.js';

import { AppError } from '../../src/shared/errors/app-error.js';

import type { AuthValidator } from '../../src/shared/middlewares/authenticate.middleware.js';

import { createErrorHandler } from '../../src/shared/middlewares/error-handler.middleware.js';

const validContext: AuthContext = {
  userId: 'user-001',
  sessionId: 'session-001',
  role: 'customer',
  permissions: [],
  expiresAt: '2099-01-01T00:00:00.000Z',
};

const AUTH_CONTEXT_PATH = '/api/v1/knowledge/auth/context';

function createTestApp() {
  const validateAccessToken = vi.fn<AuthValidator['validateAccessToken']>();

  const app = express();

  app.use('/api/v1/knowledge/auth', createAuthRouter({ validateAccessToken }));

  app.use(createErrorHandler(createLogger(parseEnv({ NODE_ENV: 'test' }))));

  return {
    app,
    validateAccessToken,
  };
}

describe('Knowledge authentication router', () => {
  it('returns the current verified authentication context', async () => {
    const { app, validateAccessToken } = createTestApp();

    validateAccessToken.mockResolvedValue(validContext);

    const response = await request(app)
      .get(AUTH_CONTEXT_PATH)
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(200);

    expect(response.body).toEqual({
      success: true,
      data: {
        userId: validContext.userId,
        role: validContext.role,
        permissions: validContext.permissions,
        expiresAt: validContext.expiresAt,
      },
    });

    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('does not expose token or session ID', async () => {
    const { app, validateAccessToken } = createTestApp();

    validateAccessToken.mockResolvedValue(validContext);

    const response = await request(app)
      .get(AUTH_CONTEXT_PATH)
      .set('Authorization', 'Bearer confidential-token');

    expect(response.status).toBe(200);
    expect(response.text).not.toContain('confidential-token');
    expect(response.text).not.toContain('session-001');
    expect(response.text).not.toContain('sessionId');
  });

  it('requires authentication', async () => {
    const { app, validateAccessToken } = createTestApp();

    const response = await request(app).get(AUTH_CONTEXT_PATH);

    expect(response.status).toBe(401);
    expect(validateAccessToken).not.toHaveBeenCalled();
  });

  it('rejects an expired session', async () => {
    const { app, validateAccessToken } = createTestApp();

    validateAccessToken.mockResolvedValue({
      ...validContext,
      expiresAt: '2000-01-01T00:00:00.000Z',
    });

    const response = await request(app)
      .get(AUTH_CONTEXT_PATH)
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(401);
  });

  it('returns a safe error when authentication service fails', async () => {
    const { app, validateAccessToken } = createTestApp();

    validateAccessToken.mockRejectedValue(
      new AppError(
        'AUTH_SERVICE_UNAVAILABLE',
        503,
        'Authentication service is temporarily unavailable',
      ),
    );

    const response = await request(app)
      .get(AUTH_CONTEXT_PATH)
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(503);

    expect(response.body).toEqual({
      success: false,
      error: {
        code: 'AUTH_SERVICE_UNAVAILABLE',
        message: 'Authentication service is temporarily unavailable',
      },
    });
  });

  it('ignores untrusted identity query parameters', async () => {
    const { app, validateAccessToken } = createTestApp();

    validateAccessToken.mockResolvedValue(validContext);

    const response = await request(app)
      .get(`${AUTH_CONTEXT_PATH}?userId=other-user&role=superadmin`)
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(200);

    expect(response.body).toEqual({
      success: true,
      data: {
        userId: validContext.userId,
        role: validContext.role,
        permissions: validContext.permissions,
        expiresAt: validContext.expiresAt,
      },
    });
  });
});
