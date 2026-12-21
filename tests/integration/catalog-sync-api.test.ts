import { DeadLetterRepository } from '../../src/modules/knowledge/events/dead-letter.repository.js';
import { CatalogRetryRepository } from '../../src/modules/knowledge/events/catalog-retry.repository.js';
import request from 'supertest';

import { describe, expect, it, vi } from 'vitest';

import { createApp } from '../../src/app.js';

import { parseEnv } from '../../src/config/env.js';
import { parsePostgresEnv } from '../../src/config/postgres-env.js';

import type { AuthContext } from '../../src/integrations/auth/auth.contract.js';
import type { PostgresQueryExecutor } from '../../src/integrations/postgres/postgres.transaction.js';

import type { CatalogSyncJob } from '../../src/modules/knowledge/jobs/catalog-sync-job.types.js';
import { CatalogSyncJobRepository } from '../../src/modules/knowledge/jobs/catalog-sync-job.repository.js';

import { EventOutboxRepository } from '../../src/modules/knowledge/events/event-outbox.repository.js';

import type { PostgresDatabase } from '../../src/integrations/postgres/postgres.database.js';

import { CatalogSyncRequestService } from '../../src/modules/knowledge/ingestion/catalog-sync-request.service.js';
import { createCatalogSyncRequestIntegration } from '../../src/modules/knowledge/ingestion/catalog-sync-request.integration.js';

import type { AuthValidator } from '../../src/shared/middlewares/authenticate.middleware.js';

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

  const create = vi.spyOn(CatalogSyncJobRepository.prototype, 'create').mockResolvedValue(job);

  const findById = vi.spyOn(CatalogSyncJobRepository.prototype, 'findById').mockResolvedValue(job);

  const enqueue = vi.spyOn(EventOutboxRepository.prototype, 'enqueue').mockResolvedValue(undefined);

  const executor: PostgresQueryExecutor = {
    query: () => Promise.reject(new Error('Unexpected database query')),
  };

  const database: Pick<PostgresDatabase, 'query' | 'withTransaction'> = {
    ...executor,
    withTransaction: (work) => work(executor),
  };

  const service = new CatalogSyncRequestService(database);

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
    job,
    create,
    findById,
    enqueue,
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

    expect(fixture.enqueue).toHaveBeenCalledOnce();
  });

  it('rejects unauthenticated synchronization requests', async () => {
    const fixture = createTestApp();

    const response = await request(fixture.app).post(SYNC_PATH).send({});

    expect(response.status).toBe(401);
    expect(fixture.create).not.toHaveBeenCalled();
    expect(fixture.enqueue).not.toHaveBeenCalled();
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
    expect(fixture.enqueue).not.toHaveBeenCalled();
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
    expect(fixture.enqueue).not.toHaveBeenCalled();
  });

  it('returns 500 when outbox persistence fails', async () => {
    const fixture = createTestApp();

    fixture.enqueue.mockRejectedValue(new Error('Outbox unavailable'));

    const response = await request(fixture.app)
      .post(SYNC_PATH)
      .set('Authorization', AUTH_HEADER)
      .send({});

    expect(response.status).toBe(500);

    expect(response.body).toMatchObject({
      success: false,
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

  it('keeps health and readiness independent of outbox submission', async () => {
    const fixture = createTestApp();

    fixture.enqueue.mockRejectedValue(new Error('Outbox unavailable'));

    expect((await request(fixture.app).get('/health')).status).toBe(200);
    expect((await request(fixture.app).get('/ready')).status).toBe(200);

    expect(fixture.enqueue).not.toHaveBeenCalled();
  });
});

describe('Catalogue retry history and replay', () => {
  it('requires authentication and a privileged role for both operations', async () => {
    const fixture = createTestApp('customer');
    for (const operation of ['attempts', 'replay']) {
      const call = () =>
        operation === 'attempts'
          ? request(fixture.app).get(JOB_PATH + '/attempts')
          : request(fixture.app).post(JOB_PATH + '/replay');
      expect((await call()).status).toBe(401);
      expect((await call().set('Authorization', AUTH_HEADER)).status).toBe(403);
    }
    expect(fixture.create).not.toHaveBeenCalled();
    expect(fixture.enqueue).not.toHaveBeenCalled();
  });

  it('returns attempt history to the authenticated administrator', async () => {
    const fixture = createTestApp();
    const lookup = vi.spyOn(CatalogRetryRepository.prototype, 'attempts').mockResolvedValue([]);
    try {
      const response = await request(fixture.app)
        .get(JOB_PATH + '/attempts')
        .set('Authorization', AUTH_HEADER);
      expect(response.status).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(lookup).toHaveBeenCalledWith(JOB_ID);
    } finally {
      lookup.mockRestore();
    }
  });

  it('uses stored limits and the authenticated actor for replay', async () => {
    const fixture = createTestApp('superadmin');
    const newId = '22222222-2222-4222-8222-222222222222';
    const letterId = '33333333-3333-4333-8333-333333333333';
    fixture.create.mockResolvedValue({ ...fixture.job, id: newId });
    const lock = vi.spyOn(DeadLetterRepository.prototype, 'lockForReplay').mockResolvedValue({
      id: letterId,
      product_limit: 1,
      category_limit: 0,
      replayed_job_id: null,
    });
    const link = vi
      .spyOn(DeadLetterRepository.prototype, 'linkReplay')
      .mockResolvedValue(undefined);
    try {
      const response = await request(fixture.app)
        .post(JOB_PATH + '/replay')
        .set('Authorization', AUTH_HEADER)
        .send({ productLimit: 5, userId: 'untrusted' });
      expect(response.status).toBe(202);
      expect(response.body).toEqual({ success: true, data: { jobId: newId, status: 'queued' } });
      expect(lock).toHaveBeenCalledWith(JOB_ID);
      expect(link).toHaveBeenCalledWith(letterId, newId, 'b'.repeat(24));
      expect(fixture.create).toHaveBeenCalledWith({ productLimit: 1, categoryLimit: 0 }, 'queued');
      expect(fixture.enqueue.mock.calls[0]?.[0].payload.jobId).toBe(newId);
    } finally {
      lock.mockRestore();
      link.mockRestore();
    }
  });

  it('rejects invalid job identifiers before replay', async () => {
    const fixture = createTestApp();
    const response = await request(fixture.app)
      .post('/api/v1/knowledge/jobs/invalid/replay')
      .set('Authorization', AUTH_HEADER);
    expect(response.status).toBe(400);
    expect(fixture.create).not.toHaveBeenCalled();
    expect(fixture.enqueue).not.toHaveBeenCalled();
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

  const executor: Pick<PostgresDatabase, 'query' | 'withTransaction'> = {
    query: () => Promise.reject(new Error('Unexpected database query')),
    withTransaction: () => Promise.reject(new Error('Unexpected transaction')),
  };

  it('is disabled by default', () => {
    expect(createCatalogSyncRequestIntegration(env, postgres, executor, {})).toBeUndefined();
  });

  it('enables the local integration without connecting to Kafka', () => {
    expect(
      createCatalogSyncRequestIntegration(env, postgres, executor, {
        KNOWLEDGE_CATALOG_SYNC_ENABLED: 'true',
      }),
    ).toBeInstanceOf(CatalogSyncRequestService);
  });

  it('rejects an invalid feature flag', () => {
    expect(() =>
      createCatalogSyncRequestIntegration(env, postgres, executor, {
        KNOWLEDGE_CATALOG_SYNC_ENABLED: 'invalid',
      }),
    ).toThrow('Invalid environment configuration');
  });

  it('rejects activation outside development', () => {
    expect(() =>
      createCatalogSyncRequestIntegration(parseEnv({ NODE_ENV: 'test' }), postgres, executor, {
        KNOWLEDGE_CATALOG_SYNC_ENABLED: 'true',
      }),
    ).toThrow('Invalid environment configuration');
  });
});
