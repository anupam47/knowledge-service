import request from 'supertest';

import { describe, expect, it, vi } from 'vitest';

import { createApp } from '../../src/app.js';

import { parseEnv } from '../../src/config/env.js';

import type { AuthContext } from '../../src/integrations/auth/auth.contract.js';

import type { RagResult, RagService } from '../../src/modules/knowledge/rag/rag.service.js';

import { AppError } from '../../src/shared/errors/app-error.js';

import type { AuthValidator } from '../../src/shared/middlewares/authenticate.middleware.js';

import { RuntimeState } from '../../src/shared/runtime-state.js';

const SEARCH_PATH = '/api/v1/knowledge/search';

const AUTH_HEADER = 'Bearer test.valid.token';

const RESULT: RagResult = {
  status: 'answered',
  answer: 'Cotton clothing is suitable for summer.',

  citations: [
    {
      citationId: 'E1',
      sourceRef: `taans:product:${'a'.repeat(24)}`,
      sourceSystem: 'taans',
      entityType: 'product',
      externalId: 'a'.repeat(24),
      title: 'Cotton Shirt',
      documentId: '10000000-0000-4000-8000-000000000001',
      chunkId: '20000000-0000-4000-8000-000000000001',
      chunkIndex: 0,
    },
  ],

  commerce: null,
};

function createContext(): AuthContext {
  return {
    userId: 'b'.repeat(24),
    sessionId: '50000000-0000-4000-8000-000000000001',
    role: 'customer',
    permissions: [],
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  };
}

function createTestApp(enabled = true) {
  const context = createContext();

  const validateAccessToken = vi
    .fn<AuthValidator['validateAccessToken']>()
    .mockResolvedValue(context);

  const answer = vi.fn<RagService['answer']>().mockResolvedValue(RESULT);

  const app = createApp(
    parseEnv({ NODE_ENV: 'test' }),
    new RuntimeState(),
    '1.0.0',
    undefined,
    {
      check: () => Promise.resolve(true),
    },
    { validateAccessToken },
    enabled ? { answer } : undefined,
  );

  return {
    app,
    context,
    validateAccessToken,
    answer,
  };
}

describe('Authenticated RAG API', () => {
  it('returns a grounded answer for an authenticated request', async () => {
    const { app, context, answer, validateAccessToken } = createTestApp();

    const response = await request(app).post(SEARCH_PATH).set('Authorization', AUTH_HEADER).send({
      query: 'cotton clothing',
    });

    expect(response.status).toBe(200);

    expect(response.body).toEqual({
      success: true,
      data: RESULT,
    });

    expect(response.headers['cache-control']).toBe('no-store');

    expect(validateAccessToken).toHaveBeenCalledWith('test.valid.token');

    expect(answer).toHaveBeenCalledWith(
      { authContext: context },
      { query: 'cotton clothing' },
      false,
    );
  });

  it('passes the explicit commerce option separately', async () => {
    const { app, context, answer } = createTestApp();

    const response = await request(app)
      .post(SEARCH_PATH)
      .set('Authorization', AUTH_HEADER)
      .send({
        query: 'current price',
        limit: 3,
        filters: {
          entityType: 'product',
        },
        includeCommerce: true,
      });

    expect(response.status).toBe(200);

    expect(answer).toHaveBeenCalledWith(
      { authContext: context },
      {
        query: 'current price',
        limit: 3,
        filters: {
          entityType: 'product',
        },
      },
      true,
    );
  });

  it('rejects requests without authentication', async () => {
    const { app, validateAccessToken, answer } = createTestApp();

    const response = await request(app).post(SEARCH_PATH).send({ query: 'cotton' });

    expect(response.status).toBe(401);

    expect(response.body).toMatchObject({
      success: false,
      error: {
        code: 'AUTH_REQUIRED',
      },
    });

    expect(validateAccessToken).not.toHaveBeenCalled();
    expect(answer).not.toHaveBeenCalled();
  });

  it('rejects malformed bearer authorization', async () => {
    const { app, validateAccessToken, answer } = createTestApp();

    const response = await request(app)
      .post(SEARCH_PATH)
      .set('Authorization', 'Basic invalid')
      .send({ query: 'cotton' });

    expect(response.status).toBe(401);

    expect(validateAccessToken).not.toHaveBeenCalled();
    expect(answer).not.toHaveBeenCalled();
  });

  it('rejects tokens denied by the authentication service', async () => {
    const { app, validateAccessToken, answer } = createTestApp();

    validateAccessToken.mockRejectedValue(
      new AppError('AUTH_INVALID_TOKEN', 401, 'Invalid access token'),
    );

    const response = await request(app)
      .post(SEARCH_PATH)
      .set('Authorization', AUTH_HEADER)
      .send({ query: 'cotton' });

    expect(response.status).toBe(401);

    expect(answer).not.toHaveBeenCalled();
  });

  it('rejects expired authentication context', async () => {
    const { app, context, validateAccessToken, answer } = createTestApp();

    validateAccessToken.mockResolvedValue({
      ...context,
      expiresAt: new Date(Date.now() - 1000).toISOString(),
    });

    const response = await request(app)
      .post(SEARCH_PATH)
      .set('Authorization', AUTH_HEADER)
      .send({ query: 'cotton' });

    expect(response.status).toBe(401);

    expect(response.body).toMatchObject({
      error: {
        code: 'AUTH_SESSION_EXPIRED',
      },
    });

    expect(answer).not.toHaveBeenCalled();
  });

  it('rejects invalid commerce options', async () => {
    const { app, answer } = createTestApp();

    const response = await request(app).post(SEARCH_PATH).set('Authorization', AUTH_HEADER).send({
      query: 'cotton',
      includeCommerce: 'true',
    });

    expect(response.status).toBe(400);

    expect(response.body).toMatchObject({
      error: {
        code: 'INVALID_RETRIEVAL_QUERY',
      },
    });

    expect(answer).not.toHaveBeenCalled();
  });

  it('rejects non-object request bodies', async () => {
    const { app, answer } = createTestApp();

    const response = await request(app)
      .post(SEARCH_PATH)
      .set('Authorization', AUTH_HEADER)
      .send([]);

    expect(response.status).toBe(400);
    expect(answer).not.toHaveBeenCalled();
  });

  it('returns a safe response when RAG is disabled', async () => {
    const { app, answer } = createTestApp(false);

    const response = await request(app)
      .post(SEARCH_PATH)
      .set('Authorization', AUTH_HEADER)
      .send({ query: 'cotton' });

    expect(response.status).toBe(503);

    expect(response.body).toMatchObject({
      success: false,
      error: {
        code: 'RAG_DISABLED',
      },
    });

    expect(answer).not.toHaveBeenCalled();
  });

  it('preserves retrieval input validation errors', async () => {
    const { app, answer } = createTestApp();

    answer.mockRejectedValue(
      new AppError('INVALID_RETRIEVAL_QUERY', 400, 'Invalid catalogue search query or filters'),
    );

    const response = await request(app)
      .post(SEARCH_PATH)
      .set('Authorization', AUTH_HEADER)
      .send({ query: '' });

    expect(response.status).toBe(400);

    expect(response.body).toMatchObject({
      error: {
        code: 'INVALID_RETRIEVAL_QUERY',
      },
    });
  });

  it('preserves safe provider failure responses', async () => {
    const { app, answer } = createTestApp();

    answer.mockRejectedValue(
      new AppError('LLM_PROVIDER_UNAVAILABLE', 503, 'Language model unavailable'),
    );

    const response = await request(app)
      .post(SEARCH_PATH)
      .set('Authorization', AUTH_HEADER)
      .send({ query: 'cotton' });

    expect(response.status).toBe(503);

    expect(response.body).toMatchObject({
      error: {
        code: 'LLM_PROVIDER_UNAVAILABLE',
      },
    });

    expect(response.headers['cache-control']).toBe('no-store');
  });
});
