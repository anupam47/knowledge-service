import request from 'supertest';

import { describe, expect, it, vi } from 'vitest';

import { createApp } from '../../src/app.js';
import { parseEnv } from '../../src/config/env.js';

import {
  DatabaseReadinessProbe,
  type DatabaseReadiness,
} from '../../src/shared/health/database-readiness.js';

import { createLogger } from '../../src/shared/logger/logger.js';
import { RuntimeState } from '../../src/shared/runtime-state.js';

const env = parseEnv({
  NODE_ENV: 'test',
});

function createTestApp(databaseReadiness: DatabaseReadiness, runtime = new RuntimeState()) {
  const app = createApp(env, runtime, '1.0.0', createLogger(env), databaseReadiness);

  return {
    app,
    runtime,
  };
}

describe('Database readiness API', () => {
  it('skips the database check before accepting traffic', async () => {
    const check = vi.fn(() => Promise.resolve(true));

    const { app } = createTestApp({ check });

    const response = await request(app).get('/ready');

    expect(response.status).toBe(503);

    expect(response.body).toEqual({
      success: false,
      service: 'knowledge-service',
      status: 'not_ready',
      checks: {
        http: 'not_accepting_traffic',
        postgresql: 'not_checked',
      },
    });

    expect(check).not.toHaveBeenCalled();

    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('reports ready when PostgreSQL is reachable', async () => {
    const ping = vi.fn(() => Promise.resolve(true));

    const probe = new DatabaseReadinessProbe({ ping });

    const { app, runtime } = createTestApp(probe);

    runtime.markAcceptingTraffic();

    const response = await request(app).get('/ready');

    expect(response.status).toBe(200);

    expect(response.body).toEqual({
      success: true,
      service: 'knowledge-service',
      status: 'ready',
      checks: {
        http: 'accepting_traffic',
        postgresql: 'connected',
      },
    });

    expect(ping).toHaveBeenCalledTimes(1);

    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('reports not ready without affecting liveness when PostgreSQL fails', async () => {
    const ping = vi.fn(() => Promise.resolve(false));

    const probe = new DatabaseReadinessProbe({ ping });

    const { app, runtime } = createTestApp(probe);

    runtime.markAcceptingTraffic();

    const readiness = await request(app).get('/ready');
    const health = await request(app).get('/health');

    expect(readiness.status).toBe(503);

    expect(readiness.body).toEqual({
      success: false,
      service: 'knowledge-service',
      status: 'not_ready',
      checks: {
        http: 'accepting_traffic',
        postgresql: 'unavailable',
      },
    });

    expect(health.status).toBe(200);
    expect(ping).toHaveBeenCalledTimes(1);
  });

  it('recovers readiness after PostgreSQL becomes reachable', async () => {
    const ping = vi.fn(() => Promise.resolve(true));

    ping.mockResolvedValueOnce(false);

    const probe = new DatabaseReadinessProbe({ ping });

    const { app, runtime } = createTestApp(probe);

    runtime.markAcceptingTraffic();

    const failed = await request(app).get('/ready');
    const recovered = await request(app).get('/ready');

    expect(failed.status).toBe(503);
    expect(recovered.status).toBe(200);

    expect(recovered.body).toMatchObject({
      success: true,
      checks: {
        postgresql: 'connected',
      },
    });

    expect(ping).toHaveBeenCalledTimes(2);
  });

  it('handles rejected readiness dependencies without leaking errors', async () => {
    const check = vi.fn(() => Promise.reject(new Error('Private PostgreSQL connection details')));

    const { app, runtime } = createTestApp({ check });

    runtime.markAcceptingTraffic();

    const response = await request(app).get('/ready');

    expect(response.status).toBe(503);

    expect(response.body).toMatchObject({
      success: false,
      checks: {
        postgresql: 'unavailable',
      },
    });

    expect(response.text).not.toContain('Private PostgreSQL connection details');
  });

  it('rechecks runtime state when shutdown starts during a database check', async () => {
    const runtime = new RuntimeState();

    const check = vi.fn(() => {
      runtime.markNotAcceptingTraffic();

      return Promise.resolve(true);
    });

    const { app } = createTestApp({ check }, runtime);

    runtime.markAcceptingTraffic();

    const response = await request(app).get('/ready');

    expect(response.status).toBe(503);

    expect(response.body).toEqual({
      success: false,
      service: 'knowledge-service',
      status: 'not_ready',
      checks: {
        http: 'not_accepting_traffic',
        postgresql: 'connected',
      },
    });
  });

  it('keeps health and version endpoints independent from database checks', async () => {
    const check = vi.fn(() => Promise.resolve(false));

    const { app, runtime } = createTestApp({ check });

    runtime.markAcceptingTraffic();

    expect((await request(app).get('/health')).status).toBe(200);

    expect((await request(app).get('/version')).status).toBe(200);

    expect(check).not.toHaveBeenCalled();
  });

  it('returns not ready on timeout and recovers after the pending ping settles', async () => {
    let resolvePing: (value: boolean) => void = () => {
      throw new Error('Pending ping was not initialized');
    };

    const pending = new Promise<boolean>((resolve) => {
      resolvePing = resolve;
    });

    const ping = vi.fn(() => Promise.resolve(true));

    ping.mockReturnValueOnce(pending);

    const probe = new DatabaseReadinessProbe({ ping }, 20);

    const { app, runtime } = createTestApp(probe);

    runtime.markAcceptingTraffic();

    try {
      const first = await request(app).get('/ready');

      const second = await request(app).get('/ready');

      expect(first.status).toBe(503);
      expect(second.status).toBe(503);

      expect(ping).toHaveBeenCalledTimes(1);
    } finally {
      resolvePing(true);
    }

    await pending;

    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });

    const recovered = await request(app).get('/ready');

    expect(recovered.status).toBe(200);
    expect(ping).toHaveBeenCalledTimes(2);
  });
});
