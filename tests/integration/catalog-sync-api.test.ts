import request from 'supertest';

import { describe, expect, it, vi } from 'vitest';

import { createApp } from '../../src/app.js';

import { parseEnv } from '../../src/config/env.js';
import { parsePostgresEnv } from '../../src/config/postgres-env.js';

import type { AuthContext } from '../../src/integrations/auth/auth.contract.js';
import type { PostgresQueryExecutor } from '../../src/integrations/postgres/postgres.transaction.js';

import type { CatalogSyncJob } from '../../src/modules/knowledge/jobs/catalog-sync-job.types.js';
import type { CatalogSyncJobRepository } from '../../src/modules/knowledge/jobs/catalog-sync-job.repository.js';

import type { CatalogSyncRequestedEvent } from '../../src/modules/knowledge/ingestion/catalog-sync.event.js';

import { CatalogSyncRequestService } from '../../src/modules/knowledge/ingestion/catalog-sync-request.service.js';
import { createCatalogSyncRequestIntegration } from '../../src/modules/knowledge/ingestion/catalog-sync-request.integration.js';

import type { AuthValidator } from '../../src/shared/middlewares/authenticate.middleware.js';

import { createLogger } from '../../src/shared/logger/logger.js';
import { RuntimeState } from '../../src/shared/runtime-state.js';

const SYNC_PATH = '/api/v1/knowledge/catalog/sync';
const JOB_ID = '11111111-1111-4111-8111-111111111111';
const JOB_PATH = `/api/v1/knowledge/jobs/${JOB_ID}`;

const AUTH_HEADER = 'Bearer test.valid.token';

const timestamp = new Date('2026-01-01T10:00:00.000Z');

function createTestApp(role = 'admin', enabled = true) {
  const context: AuthContext = {
    userId: 'b'.repeat(24),
    sessionId: '50000000-0000-4000-8000-000000000001',
    role,
    permissions: [],
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  };

  const job: CatalogSyncJob = {
    id: JOB_ID,
    sourceSystem: 'taans',
    status: 'queued',
    productLimit: 5,
    categoryLimit: 3,
    selectionReady: false,
    selectedProductCount: 0,
    selectedCategoryCount: 0,
    selectedCount: 0,
    createdCount: 0,
    unchangedCount: 0,
    staleCount: 0,
    conflictCount: 0,
    failedCount: 0,
    processedCount: 0,
    failureCode: null,
    startedAt: timestamp,
    updatedAt: timestamp,
    finishedAt: null,
  };

  const validateAccessToken = vi
    .fn<AuthValidator['validateAccessToken']>()
    .mockResolvedValue(context);

  const create = vi.fn<CatalogSyncJobRepository['create']>().mockResolvedValue(job);

  const findById = vi.fn<CatalogSyncJobRepository['findById']>().mockResolvedValue(job);

  const publish = vi
    .fn<(event: CatalogSyncRequestedEvent) => Promise<void>>()
    .mockResolvedValue(undefined);

  const service = new CatalogSyncRequestService({ create, findById }, publish);

  const runtime = new RuntimeState();

  runtime.markAcceptingTraffic();

  const app = createApp(
    parseEnv({ NODE_ENV: 'test' }),
    runtime,
    '1.0.0',
    undefined,
    {
      check: () => Promise.resolve(true),
    },
    { validateAccessToken },
    undefined,
    enabled ? service : undefined,
  );

  return {
    app,
    create,
    findById,
    publish,
    validateAccessToken,
  };
}

describe('Asynchronous catalogue sync API', () => {
  it.each(['admin', 'superadmin'])('accepts catalogue synchronization for %s', async (role) => {
    const fixture = createTestApp(role);

    const response = await request(fixture.app)
      .post(SYNC_PATH)
      .set('Authorization', AUTH_HEADER)
      .send({});

    expect(response.status).toBe(202);

    expect(response.body).toEqual({
      success: true,
      data: {
        jobId: JOB_ID,
        status: 'queued',
      },
    });

    expect(response.headers['cache-control']).toBe('no-store');

    expect(fixture.create).toHaveBeenCalledWith({ productLimit: 5, categoryLimit: 3 }, 'queued');

    expect(fixture.publish).toHaveBeenCalledOnce();
  });

  it('rejects unauthenticated synchronization requests', async () => {
    const fixture = createTestApp();

    const response = await request(fixture.app).post(SYNC_PATH).send({});

    expect(response.status).toBe(401);
    expect(fixture.create).not.toHaveBeenCalled();
    expect(fixture.publish).not.toHaveBeenCalled();
  });

  it('prevents customers from starting or inspecting jobs', async () => {
    const fixture = createTestApp('customer');

    const submission = await request(fixture.app)
      .post(SYNC_PATH)
      .set('Authorization', AUTH_HEADER)
      .send({});

    const status = await request(fixture.app).get(JOB_PATH).set('Authorization', AUTH_HEADER);

    expect(submission.status).toBe(403);
    expect(status.status).toBe(403);

    expect(fixture.create).not.toHaveBeenCalled();
    expect(fixture.publish).not.toHaveBeenCalled();
    expect(fixture.findById).not.toHaveBeenCalled();
  });

  it('rejects invalid synchronization limits', async () => {
    const fixture = createTestApp();

    const response = await request(fixture.app)
      .post(SYNC_PATH)
      .set('Authorization', AUTH_HEADER)
      .send({ productLimit: 100 });

    expect(response.status).toBe(400);
    expect(fixture.create).not.toHaveBeenCalled();
    expect(fixture.publish).not.toHaveBeenCalled();
  });

  it('returns 503 when Kafka publishing fails', async () => {
    const fixture = createTestApp();

    fixture.publish.mockRejectedValue(new Error('Kafka unavailable'));

    const response = await request(fixture.app)
      .post(SYNC_PATH)
      .set('Authorization', AUTH_HEADER)
      .send({});

    expect(response.status).toBe(503);

    expect(response.body).toMatchObject({
      success: false,
      error: {
        code: 'CATALOG_SYNC_PUBLISH_FAILED',
      },
    });
  });

  it('returns the durable job status', async () => {
    const fixture = createTestApp();

    const response = await request(fixture.app).get(JOB_PATH).set('Authorization', AUTH_HEADER);

    expect(response.status).toBe(200);

    expect(response.body).toMatchObject({
      success: true,
      data: {
        id: JOB_ID,
        status: 'queued',
      },
    });

    expect(response.headers['cache-control']).toBe('no-store');
    expect(fixture.findById).toHaveBeenCalledWith(JOB_ID);
  });

  it('returns 404 for an unknown job', async () => {
    const fixture = createTestApp();

    fixture.findById.mockResolvedValue(null);

    const response = await request(fixture.app).get(JOB_PATH).set('Authorization', AUTH_HEADER);

    expect(response.status).toBe(404);
  });

  it('rejects an invalid job ID', async () => {
    const fixture = createTestApp();

    const response = await request(fixture.app)
      .get('/api/v1/knowledge/jobs/invalid')
      .set('Authorization', AUTH_HEADER);

    expect(response.status).toBe(400);
    expect(fixture.findById).not.toHaveBeenCalled();
  });

  it('rejects synchronization when the feature is disabled', async () => {
    const fixture = createTestApp('admin', false);

    const response = await request(fixture.app)
      .post(SYNC_PATH)
      .set('Authorization', AUTH_HEADER)
      .send({});

    expect(response.status).toBe(503);

    expect(response.body).toMatchObject({
      success: false,
      error: {
        code: 'CATALOG_SYNC_DISABLED',
      },
    });

    expect(fixture.create).not.toHaveBeenCalled();
  });

  it('keeps health and readiness independent of Kafka publishing', async () => {
    const fixture = createTestApp();

    fixture.publish.mockRejectedValue(new Error('Kafka unavailable'));

    expect((await request(fixture.app).get('/health')).status).toBe(200);
    expect((await request(fixture.app).get('/ready')).status).toBe(200);

    expect(fixture.publish).not.toHaveBeenCalled();
  });
});

describe('Catalogue sync integration configuration', () => {
  const env = parseEnv({
    NODE_ENV: 'development',
    LOG_LEVEL: 'silent',
    TAANS_CATALOG_BASE_URL: 'http://localhost:3000/api/v1',
  });

  const postgres = parsePostgresEnv(
    {
      DATABASE_URL:
        'postgresql://knowledge_app:synthetic-password@127.0.0.1:5433/knowledge_service_dev',
    },
    env.NODE_ENV,
  );

  const executor: PostgresQueryExecutor = {
    query: () => Promise.reject(new Error('Unexpected database query')),
  };

  const logger = createLogger(env);

  it('is disabled by default', () => {
    expect(
      createCatalogSyncRequestIntegration(env, postgres, executor, logger, {}),
    ).toBeUndefined();
  });

  it('enables the local integration without connecting to Kafka', () => {
    expect(
      createCatalogSyncRequestIntegration(env, postgres, executor, logger, {
        KNOWLEDGE_CATALOG_SYNC_ENABLED: 'true',
      }),
    ).toBeInstanceOf(CatalogSyncRequestService);
  });

  it('rejects an invalid feature flag', () => {
    expect(() =>
      createCatalogSyncRequestIntegration(env, postgres, executor, logger, {
        KNOWLEDGE_CATALOG_SYNC_ENABLED: 'invalid',
      }),
    ).toThrow('Invalid environment configuration');
  });

  it('rejects activation outside development', () => {
    expect(() =>
      createCatalogSyncRequestIntegration(
        parseEnv({ NODE_ENV: 'test' }),
        postgres,
        executor,
        logger,
        { KNOWLEDGE_CATALOG_SYNC_ENABLED: 'true' },
      ),
    ).toThrow('Invalid environment configuration');
  });
});
