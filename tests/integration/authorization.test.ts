import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { parseEnv } from '../../src/config/env.js';

import type { AuthContext } from '../../src/integrations/auth/auth.contract.js';

import { requireResourceOwner } from '../../src/shared/authorization/resource-ownership.js';

import { createLogger } from '../../src/shared/logger/logger.js';

import { createAuthenticateMiddleware } from '../../src/shared/middlewares/authenticate.middleware.js';

import { createAuthorizeRolesMiddleware } from '../../src/shared/middlewares/authorize-roles.middleware.js';

import { createAuthorizePermissionsMiddleware } from '../../src/shared/middlewares/authorize-permissions.middleware.js';

import { createErrorHandler } from '../../src/shared/middlewares/error-handler.middleware.js';

const context: AuthContext = {
  userId: 'user-001',
  sessionId: 'session-001',
  role: 'admin',
  permissions: ['fixture_read', 'fixture_write'],
  expiresAt: '2099-01-01T00:00:00.000Z',
};

function createTestApp(authContext: AuthContext = context) {
  const app = express();

  const authenticate = createAuthenticateMiddleware({
    validateAccessToken: () => Promise.resolve(authContext),
  });

  const allowAdmin = createAuthorizeRolesMiddleware('admin', 'superadmin');

  const requirePermissions = createAuthorizePermissionsMiddleware('fixture_read', 'fixture_write');

  app.get('/roles', authenticate, allowAdmin, (_req, res) => {
    res.json({ success: true });
  });

  app.get('/permissions', authenticate, requirePermissions, (_req, res) => {
    res.json({ success: true });
  });

  app.get('/combined', authenticate, allowAdmin, requirePermissions, (_req, res) => {
    res.json({ success: true });
  });

  app.get('/without-auth', allowAdmin, (_req, res) => {
    res.json({ success: true });
  });

  app.get('/owned', authenticate, (req, res) => {
    requireResourceOwner(req, 'user-001');
    res.json({ success: true });
  });

  app.use(createErrorHandler(createLogger(parseEnv({ NODE_ENV: 'test' }))));

  return app;
}

describe('Role-based authorization', () => {
  it.each(['admin', 'superadmin'])('permits an explicitly allowed role: %s', async (role) => {
    const response = await request(createTestApp({ ...context, role }))
      .get('/roles')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(200);
  });

  it.each(['customer', 'Admin', 'unknown'])('rejects a non-allowed role: %s', async (role) => {
    const response = await request(createTestApp({ ...context, role }))
      .get('/roles')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(403);
  });

  it('rejects authorization without authentication', async () => {
    const response = await request(createTestApp()).get('/without-auth');

    expect(response.status).toBe(401);
  });

  it('rejects expired verified context', async () => {
    const response = await request(
      createTestApp({
        ...context,
        expiresAt: '2000-01-01T00:00:00.000Z',
      }),
    )
      .get('/roles')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(401);
  });

  it('rejects role policies with no permitted roles', () => {
    expect(() => createAuthorizeRolesMiddleware()).toThrow('Invalid authorization policy');
  });
});

describe('Permission-based authorization', () => {
  it('permits all required permissions', async () => {
    const response = await request(createTestApp())
      .get('/permissions')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(200);
  });

  it.each([
    { permissions: [] },
    { permissions: ['fixture_read'] },
    { permissions: ['fixture_write'] },
    { permissions: ['FIXTURE_READ', 'fixture_write'] },
  ])('rejects incomplete permission sets', async ({ permissions }) => {
    const response = await request(createTestApp({ ...context, permissions }))
      .get('/permissions')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(403);
  });

  it('rejects a superadmin without required permissions', async () => {
    const response = await request(
      createTestApp({
        ...context,
        role: 'superadmin',
        permissions: [],
      }),
    )
      .get('/permissions')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(403);
  });

  it('rejects an empty permission policy', () => {
    expect(() => createAuthorizePermissionsMiddleware()).toThrow('Invalid authorization policy');
  });
});

describe('Combined authorization policies', () => {
  it('allows a verified role with all permissions', async () => {
    const response = await request(createTestApp())
      .get('/combined')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(200);
  });

  it('rejects permissions without an allowed role', async () => {
    const response = await request(
      createTestApp({
        ...context,
        role: 'customer',
      }),
    )
      .get('/combined')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(403);
  });

  it('rejects an allowed role without required permissions', async () => {
    const response = await request(
      createTestApp({
        ...context,
        permissions: [],
      }),
    )
      .get('/combined')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(403);
  });
});

describe('Resource ownership protection', () => {
  it('allows the resource owner', async () => {
    const response = await request(createTestApp())
      .get('/owned')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(200);
  });

  it('hides another user resource', async () => {
    const response = await request(
      createTestApp({
        ...context,
        userId: 'other-user',
      }),
    )
      .get('/owned')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(404);

    expect(response.body).toEqual({
      success: false,
      error: {
        code: 'RESOURCE_NOT_FOUND',
        message: 'Resource not found',
      },
    });
  });

  it('ignores forged ownership query parameters', async () => {
    const response = await request(
      createTestApp({
        ...context,
        userId: 'other-user',
      }),
    )
      .get('/owned?userId=user-001&role=superadmin')
      .set('Authorization', 'Bearer test-token');

    expect(response.status).toBe(404);
  });
});
