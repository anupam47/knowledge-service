import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createApp } from '../../src/app.js';
import { parseEnv } from '../../src/config/env.js';
import { createHttpLogger } from '../../src/shared/logger/http-logger.js';
import { createLogger } from '../../src/shared/logger/logger.js';
import { createErrorHandler } from '../../src/shared/middlewares/error-handler.middleware.js';
import { RuntimeState } from '../../src/shared/runtime-state.js';

const env = parseEnv({ NODE_ENV: 'test' });
const app = createApp(env, new RuntimeState(), '1.0.0', undefined, {
  check: () => Promise.resolve(true),
});
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

function createLogCapture() {
  const lines: string[] = [];
  const logger = createLogger(parseEnv({ NODE_ENV: 'test', LOG_LEVEL: 'trace' }), {
    write(message: string): void {
      lines.push(message);
    },
  });

  return {
    logger,
    text: () => lines.join(''),
    records: (): unknown[] =>
      lines
        .join('')
        .split('\n')
        .filter(Boolean)
        .map((line): unknown => {
          const record: unknown = JSON.parse(line);
          return record;
        }),
  };
}

function headerValue(headers: unknown, name: string): unknown {
  if (typeof headers !== 'object' || headers === null) {
    return undefined;
  }

  return (headers as Record<string, unknown>)[name];
}

function requestIdFrom(headers: unknown): string {
  const value = headerValue(headers, 'x-request-id');

  if (typeof value !== 'string') {
    throw new Error('X-Request-ID header is missing');
  }

  return value;
}

describe('HTTP security middleware', () => {
  it('includes Helmet security headers', async () => {
    const response = await request(app).get('/health');

    expect(response.status).toBe(200);
    expect(headerValue(response.headers, 'x-content-type-options')).toBe('nosniff');
    expect(headerValue(response.headers, 'x-frame-options')).toBeDefined();
    expect(headerValue(response.headers, 'content-security-policy')).toBeDefined();
    expect(headerValue(response.headers, 'x-powered-by')).toBeUndefined();
  });

  it('allows the configured frontend and exposes the request ID', async () => {
    const response = await request(app).get('/health').set('Origin', env.CLIENT_ORIGIN);

    expect(response.status).toBe(200);
    expect(headerValue(response.headers, 'access-control-allow-origin')).toBe(env.CLIENT_ORIGIN);
    expect(headerValue(response.headers, 'access-control-expose-headers')).toContain(
      'X-Request-ID',
    );
    expect(headerValue(response.headers, 'access-control-allow-credentials')).toBeUndefined();
  });

  it('does not authorize an unapproved browser origin', async () => {
    const response = await request(app).get('/health').set('Origin', 'https://unapproved.example');

    // The HTTP endpoint remains public; the browser cannot read it cross-origin.
    expect(response.status).toBe(200);
    expect(headerValue(response.headers, 'access-control-allow-origin')).toBeUndefined();
  });

  it('allows requests without an Origin header', async () => {
    const response = await request(app).get('/health');

    expect(response.status).toBe(200);
    expect(headerValue(response.headers, 'access-control-allow-origin')).toBeUndefined();
  });

  it('supports bearer-token CORS preflight', async () => {
    const response = await request(app)
      .options('/health')
      .set('Origin', env.CLIENT_ORIGIN)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'authorization,content-type');

    expect(response.status).toBe(204);
    expect(headerValue(response.headers, 'access-control-allow-origin')).toBe(env.CLIENT_ORIGIN);
    expect(headerValue(response.headers, 'access-control-allow-headers')).toContain(
      'Authorization',
    );
    expect(headerValue(response.headers, 'access-control-allow-methods')).toContain('POST');
    expect(requestIdFrom(response.headers)).toMatch(uuidPattern);
  });

  it('assigns unique IDs instead of trusting caller-supplied IDs', async () => {
    const first = await request(app).get('/health').set('X-Request-ID', 'untrusted-value');
    const second = await request(app).get('/health').set('X-Request-ID', 'untrusted-value');
    const firstId = requestIdFrom(first.headers);
    const secondId = requestIdFrom(second.headers);

    expect(firstId).toMatch(uuidPattern);
    expect(secondId).toMatch(uuidPattern);
    expect(firstId).not.toBe(secondId);
    expect(firstId).not.toBe('untrusted-value');
  });

  it('includes request IDs and security headers on errors', async () => {
    const notFound = await request(app).get('/unknown');
    const malformed = await request(app)
      .post('/unknown')
      .set('Content-Type', 'application/json')
      .send('{"bad":');

    expect(notFound.status).toBe(404);
    expect(malformed.status).toBe(400);
    expect(requestIdFrom(notFound.headers)).toMatch(uuidPattern);
    expect(requestIdFrom(malformed.headers)).toMatch(uuidPattern);
    expect(headerValue(malformed.headers, 'x-content-type-options')).toBe('nosniff');
  });
});

describe('structured safe logging', () => {
  it('records one completion with the same correlation ID and a route template', async () => {
    const capture = createLogCapture();
    const loggedApp = createApp(env, new RuntimeState(), '1.0.0', capture.logger, {
      check: () => Promise.resolve(true),
    });
    const response = await request(loggedApp).get('/health?token=private-query');

    expect(capture.records()).toHaveLength(1);
    expect(capture.records()[0]).toMatchObject({
      level: 30,
      event: 'http_request_completed',
      requestId: requestIdFrom(response.headers),
      method: 'GET',
      route: '/health',
      statusCode: 200,
      outcome: 'success',
      service: 'knowledge-service',
    });
    expect(capture.records()[0]).toHaveProperty('durationMs');
    expect(capture.text()).not.toContain('private-query');
  });

  it('omits authorization, cookies, concrete paths, query strings and request bodies', async () => {
    const capture = createLogCapture();
    const loggedApp = createApp(env, new RuntimeState(), '1.0.0', capture.logger, {
      check: () => Promise.resolve(true),
    });

    const response = await request(loggedApp)
      .post('/private-path?token=private-query')
      .set('Authorization', 'Bearer private-token')
      .set('Cookie', 'session=private-cookie')
      .set('X-Request-ID', 'private-incoming-id')
      .send({ value: 'private-body' });

    expect(response.status).toBe(404);
    expect(capture.records()).toHaveLength(1);
    expect(capture.records()[0]).toMatchObject({
      level: 40,
      statusCode: 404,
      outcome: 'client_error',
      route: 'unresolved',
    });
    for (const value of [
      'private-path',
      'private-query',
      'private-token',
      'private-cookie',
      'private-incoming-id',
      'private-body',
    ]) {
      expect(capture.text()).not.toContain(value);
    }
  });

  it('logs malformed JSON without leaking parser details or raw body', async () => {
    const capture = createLogCapture();
    const loggedApp = createApp(env, new RuntimeState(), '1.0.0', capture.logger, {
      check: () => Promise.resolve(true),
    });

    const response = await request(loggedApp)
      .post('/unknown')
      .set('Content-Type', 'application/json')
      .send('{"private-json":');

    expect(response.status).toBe(400);
    expect(capture.records()).toHaveLength(1);
    expect(capture.records()[0]).toMatchObject({
      level: 40,
      statusCode: 400,
      outcome: 'client_error',
    });
    expect(capture.text()).not.toContain('private-json');
  });

  it('correlates unknown failures without raw errors', async () => {
    const capture = createLogCapture();
    const isolatedApp = express();

    isolatedApp.use(createHttpLogger(capture.logger));
    isolatedApp.get('/failure', (_request, _response, next) => {
      next(
        Object.assign(new Error('private-provider-message'), {
          code: 'private-code',
        }),
      );
    });
    isolatedApp.use(createErrorHandler(capture.logger));

    const response = await request(isolatedApp).get('/failure');
    const requestId = requestIdFrom(response.headers);

    expect(response.status).toBe(500);
    expect(capture.records()).toHaveLength(2);
    expect(capture.records()[0]).toMatchObject({
      event: 'unhandled_application_error',
      requestId,
      error: { name: 'Error' },
    });
    expect(capture.records()[1]).toMatchObject({
      level: 50,
      event: 'http_request_completed',
      requestId,
      statusCode: 500,
      outcome: 'server_error',
    });
    expect(capture.text()).not.toContain('private-provider-message');
    expect(capture.text()).not.toContain('private-code');
  });

  it('redacts common credential fields in explicitly opted-in metadata', () => {
    const capture = createLogCapture();

    capture.logger.info(
      {
        password: 'private-password',
        apiKey: 'private-api-key',
        metadata: { accessToken: 'private-access-token' },
        req: {
          headers: {
            authorization: 'private-authorization',
            'x-api-key': 'private-header-key',
          },
        },
      },
      'Redaction test',
    );

    expect(capture.text()).toContain('[REDACTED]');
    for (const secret of [
      'private-password',
      'private-api-key',
      'private-access-token',
      'private-authorization',
      'private-header-key',
    ]) {
      expect(capture.text()).not.toContain(secret);
    }
  });
});
