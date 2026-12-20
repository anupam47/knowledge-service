import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import { createApp } from '../../src/app.js';
import { parseEnv } from '../../src/config/env.js';
import { readServiceVersion } from '../../src/config/version.js';
import { AppError } from '../../src/shared/errors/app-error.js';
import { createErrorHandler } from '../../src/shared/middlewares/error-handler.middleware.js';
import { createLogger } from '../../src/shared/logger/logger.js';
import { RuntimeState } from '../../src/shared/runtime-state.js';

const env = parseEnv({ NODE_ENV: 'test' });
const runtime = new RuntimeState();
const app = createApp(env, runtime, '1.0.0', undefined, { check: () => Promise.resolve(true) });

beforeEach(() => {
  runtime.markNotAcceptingTraffic();
});

describe('HTTP application foundation', () => {
  it('responds to liveness independently of readiness', async () => {
    const response = await request(app).get('/health');

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      success: true,
      service: 'knowledge-service',
      status: 'healthy',
    });
    expect(response.body).toHaveProperty('uptime');
    expect(response.body).toHaveProperty('timestamp');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['x-powered-by']).toBeUndefined();
  });

  it('is not ready before accepting traffic', async () => {
    const response = await request(app).get('/ready');

    expect(response.status).toBe(503);
    expect(response.body).toEqual({
      success: false,
      service: 'knowledge-service',
      status: 'not_ready',
      checks: { http: 'not_accepting_traffic', postgresql: 'not_checked' },
    });
  });

  it('is ready after marking the runtime accepting traffic', async () => {
    runtime.markAcceptingTraffic();

    const response = await request(app).get('/ready');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      success: true,
      service: 'knowledge-service',
      status: 'ready',
      checks: { http: 'accepting_traffic', postgresql: 'connected' },
    });
  });

  it('becomes not ready again when draining', async () => {
    runtime.markAcceptingTraffic();
    runtime.markNotAcceptingTraffic();

    expect((await request(app).get('/ready')).status).toBe(503);
    expect((await request(app).get('/health')).status).toBe(200);
  });

  it('reports version without inventing a commit', async () => {
    const response = await request(app).get('/version');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      service: 'knowledge-service',
      version: '1.0.0',
      environment: 'test',
      commit: null,
    });
    expect(readServiceVersion()).toMatch(/^\d+\.\d+\.\d+/u);
  });

  it('returns structured 404 errors', async () => {
    const response = await request(app).get('/not-a-route');

    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      success: false,
      error: { code: 'NOT_FOUND', message: 'Route not found' },
    });
  });

  it('rejects malformed JSON without exposing the body', async () => {
    const response = await request(app)
      .post('/not-a-route')
      .set('Content-Type', 'application/json')
      .send('{"secret":');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      success: false,
      error: {
        code: 'INVALID_JSON',
        message: 'Request body contains invalid JSON',
      },
    });
  });

  it('rejects oversized JSON', async () => {
    const response = await request(app)
      .post('/not-a-route')
      .send({ value: 'x'.repeat(105 * 1024) });

    expect(response.status).toBe(413);
    expect(response.body).toMatchObject({
      success: false,
      error: { code: 'PAYLOAD_TOO_LARGE' },
    });
  });

  it('handles a known application error', async () => {
    const isolatedApp = express();

    isolatedApp.get('/failure', (_request, _response, next) => {
      next(new AppError('EXAMPLE_CONFLICT', 409, 'Request conflicts with current state'));
    });

    isolatedApp.use(createErrorHandler(createLogger(env)));

    const response = await request(isolatedApp).get('/failure');

    expect(response.status).toBe(409);
    expect(response.body).toEqual({
      success: false,
      error: {
        code: 'EXAMPLE_CONFLICT',
        message: 'Request conflicts with current state',
      },
    });
  });

  it('does not leak unknown error messages', async () => {
    const isolatedApp = express();

    isolatedApp.get('/failure', (_request, _response, next) => {
      next(new Error('private details must not leak'));
    });

    isolatedApp.use(createErrorHandler(createLogger(env)));

    const response = await request(isolatedApp).get('/failure');

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      success: false,
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'An unexpected error occurred',
      },
    });
  });
});
