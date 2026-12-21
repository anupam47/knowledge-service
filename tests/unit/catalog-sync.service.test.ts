import { parseCatalogSyncMessage } from '../../src/modules/knowledge/ingestion/catalog-sync-message.handler.js';

import type { ProcessedEventRepository } from '../../src/modules/knowledge/events/processed-event.repository.js';
import { EventOutboxRepository } from '../../src/modules/knowledge/events/event-outbox.repository.js';
import { describe, expect, it, vi } from 'vitest';

import type { PostgresDatabase } from '../../src/integrations/postgres/postgres.database.js';

import type { PostgresQueryExecutor } from '../../src/integrations/postgres/postgres.transaction.js';

import type {
  CatalogProductDto,
  CatalogCategoryDto,
} from '../../src/integrations/taans/catalog.types.js';

import { AppError } from '../../src/shared/errors/app-error.js';

import { CatalogSyncJobRepository } from '../../src/modules/knowledge/jobs/catalog-sync-job.repository.js';

import type { CatalogSyncJob } from '../../src/modules/knowledge/jobs/catalog-sync-job.types.js';

import { CatalogIngestionService } from '../../src/modules/knowledge/ingestion/catalog-ingestion.service.js';

import {
  CatalogSyncService,
  type CatalogSyncReader,
} from '../../src/modules/knowledge/ingestion/catalog-sync.service.js';

import { handleCatalogSyncMessage } from '../../src/modules/knowledge/ingestion/catalog-sync-message.handler.js';

import { createCatalogSyncRequestedEvent } from '../../src/modules/knowledge/ingestion/catalog-sync.event.js';

import { CatalogSyncRequestService } from '../../src/modules/knowledge/ingestion/catalog-sync-request.service.js';

import type { CatalogSyncRequestedEvent } from '../../src/modules/knowledge/ingestion/catalog-sync.event.js';

import type { CatalogSnapshotService } from '../../src/modules/knowledge/snapshots/catalog-snapshot.service.js';

const JOB_ID = '11111111-1111-4111-8111-111111111111';

const SOURCE_ID = '22222222-2222-4222-8222-222222222222';

const DOCUMENT_ID = '33333333-3333-4333-8333-333333333333';

const TIMESTAMP = '2026-01-01T10:00:00.000Z';

function createProduct(externalId: string): CatalogProductDto {
  return {
    sourceSystem: 'taans',
    entityType: 'product',
    status: 'active',
    externalId,
    sourceUpdatedAt: TIMESTAMP,

    knowledge: {
      name: 'Example product',
      slug: `product-${externalId}`,
      description: 'Cotton material',
      shortDescription: null,
      brand: null,
      category: null,
      subCategoryIds: [],
      tags: [],

      attributes: {
        colors: [],
        sizes: [],
        materials: ['Cotton'],
      },

      variantOptions: [],
    },

    commerce: {
      price: 999,
      salePrice: null,
      currency: 'INR',
      stock: 10,
      variants: [],
    },
  };
}

function createCategory(externalId: string): CatalogCategoryDto {
  return {
    sourceSystem: 'taans',
    entityType: 'category',
    externalId,
    sourceUpdatedAt: TIMESTAMP,
    status: 'active',

    knowledge: {
      name: 'Clothing',
      slug: `category-${externalId}`,
      description: null,
      parentCategories: [],
      level: 0,
    },
  };
}

function createJob(): CatalogSyncJob {
  return {
    id: JOB_ID,
    sourceSystem: 'taans',
    status: 'running',

    productLimit: 20,
    categoryLimit: 10,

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

    startedAt: new Date(TIMESTAMP),
    updatedAt: new Date(TIMESTAMP),
    finishedAt: null,
  };
}

function createFixture(indexDocument?: (documentId: string) => Promise<void>) {
  const products = [
    createProduct('aaaaaaaaaaaaaaaaaaaaaaaa'),
    createProduct('bbbbbbbbbbbbbbbbbbbbbbbb'),
    createProduct('cccccccccccccccccccccccc'),
  ];

  const categories = [
    createCategory('dddddddddddddddddddddddd'),
    createCategory('eeeeeeeeeeeeeeeeeeeeeeee'),
  ];

  const scanProducts = vi.fn<CatalogSyncReader['scanProducts']>().mockResolvedValue({
    complete: true,
    totalProducts: products.length,
    pagesFetched: 1,
    items: products,
  });

  const getCategories = vi.fn<CatalogSyncReader['getCategories']>().mockResolvedValue({
    count: categories.length,
    items: categories,
  });

  const executor: PostgresQueryExecutor = {
    query: () => Promise.reject(new Error('Unexpected database query')),
  };

  let transactionCount = 0;

  const database: Pick<PostgresDatabase, 'query' | 'withTransaction'> = {
    ...executor,

    withTransaction: (work) => {
      transactionCount += 1;

      return work(executor);
    },
  };

  const job = createJob();

  const create = vi
    .spyOn(CatalogSyncJobRepository.prototype, 'create')
    .mockImplementation((input) => Promise.resolve({ ...job, ...input }));

  const setSelection = vi
    .spyOn(CatalogSyncJobRepository.prototype, 'setSelection')
    .mockResolvedValue(job);

  const recordOutcome = vi
    .spyOn(CatalogSyncJobRepository.prototype, 'recordOutcome')
    .mockResolvedValue(job);

  const finish = vi.spyOn(CatalogSyncJobRepository.prototype, 'finish').mockResolvedValue({
    ...job,
    status: 'completed',
    finishedAt: new Date(TIMESTAMP),
  });

  const ingest = vi.spyOn(CatalogIngestionService.prototype, 'ingest').mockResolvedValue({
    outcome: 'created',
    sourceId: SOURCE_ID,
    documentId: DOCUMENT_ID,
    revision: 1,
  });

  const capture = vi.fn<CatalogSnapshotService['capture']>().mockResolvedValue({
    jobId: JOB_ID,
    storageProvider: 'local',
    reference: {
      key: `${JOB_ID}.json`,
      sizeBytes: 100,
      sha256: 'a'.repeat(64),
    },
    createdAt: new Date(TIMESTAMP),
  });

  const service = new CatalogSyncService(
    database,
    {
      scanProducts,
      getCategories,
    },
    { capture },
    indexDocument,
  );

  return {
    service,
    products,
    categories,
    scanProducts,
    getCategories,
    create,
    setSelection,
    recordOutcome,
    finish,
    ingest,
    capture,

    getTransactionCount: () => transactionCount,
  };
}

describe('Catalogue synchronization orchestrator', () => {
  it('executes an existing claimed job without creating another job', async () => {
    const fixture = createFixture();

    await fixture.service.runClaimedJob({
      ...createJob(),
      productLimit: 1,
      categoryLimit: 0,
    });

    expect(fixture.create).not.toHaveBeenCalled();

    expect(fixture.setSelection).toHaveBeenCalledWith(JOB_ID, {
      productCount: 1,
      categoryCount: 0,
    });

    expect(fixture.ingest).toHaveBeenCalledOnce();
    expect(fixture.finish).toHaveBeenCalledWith(JOB_ID, null);
  });

  it('rejects an already processed job', async () => {
    const fixture = createFixture();

    await expect(
      fixture.service.runClaimedJob({
        ...createJob(),
        selectionReady: true,
      }),
    ).rejects.toMatchObject({
      code: 'CATALOG_SYNC_STATE_CONFLICT',
    });

    expect(fixture.scanProducts).not.toHaveBeenCalled();
    expect(fixture.ingest).not.toHaveBeenCalled();
  });

  it.each(['created', 'unchanged'] as const)(
    'indexes a document with outcome %s',
    async (outcome) => {
      const indexDocument = vi
        .fn<(documentId: string) => Promise<void>>()
        .mockResolvedValue(undefined);

      const fixture = createFixture(indexDocument);

      fixture.ingest.mockResolvedValue({
        outcome,
        sourceId: SOURCE_ID,
        documentId: DOCUMENT_ID,
        revision: 1,
      });

      await fixture.service.run({
        productLimit: 1,
        categoryLimit: 0,
      });

      expect(indexDocument).toHaveBeenCalledOnce();
      expect(indexDocument).toHaveBeenCalledWith(DOCUMENT_ID);
      expect(fixture.finish).toHaveBeenCalledWith(JOB_ID, null);
    },
  );

  it.each(['stale', 'conflict'] as const)(
    'does not index a document with outcome %s',
    async (outcome) => {
      const indexDocument = vi
        .fn<(documentId: string) => Promise<void>>()
        .mockResolvedValue(undefined);

      const fixture = createFixture(indexDocument);

      fixture.ingest.mockResolvedValue({
        outcome,
        sourceId: SOURCE_ID,
        documentId: null,
        revision: null,
      });

      await fixture.service.run({
        productLimit: 1,
        categoryLimit: 0,
      });

      expect(indexDocument).not.toHaveBeenCalled();
    },
  );

  it('stops synchronization when document indexing fails', async () => {
    const indexDocument = vi
      .fn<(documentId: string) => Promise<void>>()
      .mockRejectedValue(new Error('Synthetic indexing failure'));

    const fixture = createFixture(indexDocument);

    await fixture.service.run({
      productLimit: 2,
      categoryLimit: 0,
    });

    expect(fixture.ingest).toHaveBeenCalledOnce();

    expect(fixture.finish).toHaveBeenCalledWith(JOB_ID, 'CATALOG_SYNC_PROCESSING_FAILED');
  });

  it('rejects an accepted record without a document ID', async () => {
    const indexDocument = vi
      .fn<(documentId: string) => Promise<void>>()
      .mockResolvedValue(undefined);

    const fixture = createFixture(indexDocument);

    fixture.ingest.mockResolvedValue({
      outcome: 'created',
      sourceId: SOURCE_ID,
      documentId: null,
      revision: null,
    });

    await fixture.service.run({
      productLimit: 1,
      categoryLimit: 0,
    });

    expect(indexDocument).not.toHaveBeenCalled();

    expect(fixture.finish).toHaveBeenCalledWith(JOB_ID, 'CATALOG_SYNC_STATE_CONFLICT');
  });

  it('processes the selected bounded catalogue sample', async () => {
    const fixture = createFixture();

    const result = await fixture.service.run({
      productLimit: 2,
      categoryLimit: 1,
    });

    expect(fixture.create).toHaveBeenCalledWith({
      productLimit: 2,
      categoryLimit: 1,
    });

    expect(fixture.setSelection).toHaveBeenCalledWith(JOB_ID, {
      productCount: 2,
      categoryCount: 1,
    });

    expect(fixture.ingest.mock.calls.map(([entity]) => entity.entityType)).toEqual([
      'category',
      'product',
      'product',
    ]);

    expect(fixture.capture).toHaveBeenCalledExactlyOnceWith(JOB_ID, [
      ...fixture.categories.slice(0, 1),
      ...fixture.products.slice(0, 2),
    ]);

    expect(fixture.setSelection.mock.invocationCallOrder[0]).toBeLessThan(
      fixture.capture.mock.invocationCallOrder[0] ?? 0,
    );

    expect(fixture.capture.mock.invocationCallOrder[0]).toBeLessThan(
      fixture.ingest.mock.invocationCallOrder[0] ?? 0,
    );

    expect(fixture.ingest).toHaveBeenCalledTimes(3);

    expect(fixture.getTransactionCount()).toBe(3);

    expect(fixture.recordOutcome).toHaveBeenCalledTimes(3);

    expect(fixture.finish).toHaveBeenCalledWith(JOB_ID, null);

    expect(result.status).toBe('completed');
  });

  it('skips product discovery for a category-only job', async () => {
    const fixture = createFixture();

    await fixture.service.run({
      productLimit: 0,
      categoryLimit: 1,
    });

    expect(fixture.scanProducts).not.toHaveBeenCalled();

    expect(fixture.getCategories).toHaveBeenCalledOnce();

    expect(fixture.ingest).toHaveBeenCalledOnce();
  });

  it('skips category discovery for a product-only job', async () => {
    const fixture = createFixture();

    await fixture.service.run({
      productLimit: 1,
      categoryLimit: 0,
    });

    expect(fixture.getCategories).not.toHaveBeenCalled();

    expect(fixture.scanProducts).toHaveBeenCalledOnce();

    expect(fixture.ingest).toHaveBeenCalledOnce();
  });

  it('handles a verified empty catalogue', async () => {
    const fixture = createFixture();

    fixture.scanProducts.mockResolvedValue({
      complete: true,
      totalProducts: 0,
      pagesFetched: 1,
      items: [],
    });

    fixture.getCategories.mockResolvedValue({
      count: 0,
      items: [],
    });

    await fixture.service.run({
      productLimit: 20,
      categoryLimit: 10,
    });

    expect(fixture.setSelection).toHaveBeenCalledWith(JOB_ID, {
      productCount: 0,
      categoryCount: 0,
    });

    expect(fixture.capture).toHaveBeenCalledWith(JOB_ID, []);

    expect(fixture.ingest).not.toHaveBeenCalled();

    expect(fixture.finish).toHaveBeenCalledWith(JOB_ID, null);
  });

  it('does not ingest categories when product pagination fails', async () => {
    const fixture = createFixture();

    fixture.scanProducts.mockRejectedValue(
      new AppError('CATALOG_SCAN_INCONSISTENT', 502, 'Inconsistent pagination'),
    );

    await fixture.service.run({
      productLimit: 20,
      categoryLimit: 10,
    });

    expect(fixture.getCategories).toHaveBeenCalledOnce();

    expect(fixture.setSelection).not.toHaveBeenCalled();

    expect(fixture.capture).not.toHaveBeenCalled();

    expect(fixture.ingest).not.toHaveBeenCalled();

    expect(fixture.finish).toHaveBeenCalledWith(JOB_ID, 'CATALOG_SCAN_INCONSISTENT');
  });

  it('preserves the safe rate-limit failure code', async () => {
    const fixture = createFixture();

    fixture.getCategories.mockRejectedValue(
      new AppError('CATALOG_RATE_LIMITED', 503, 'Catalogue rate limited'),
    );

    await fixture.service.run({
      productLimit: 20,
      categoryLimit: 10,
    });

    expect(fixture.scanProducts).not.toHaveBeenCalled();

    expect(fixture.ingest).not.toHaveBeenCalled();

    expect(fixture.finish).toHaveBeenCalledWith(JOB_ID, 'CATALOG_RATE_LIMITED');
  });

  it('rejects inconsistent product selection counts', async () => {
    const fixture = createFixture();

    fixture.scanProducts.mockResolvedValue({
      complete: true,
      totalProducts: 100,
      pagesFetched: 1,
      items: fixture.products,
    });

    await fixture.service.run({
      productLimit: 20,
      categoryLimit: 0,
    });

    expect(fixture.ingest).not.toHaveBeenCalled();

    expect(fixture.finish).toHaveBeenCalledWith(JOB_ID, 'CATALOG_SCAN_INCONSISTENT');
  });

  it('rejects inconsistent category selection counts', async () => {
    const fixture = createFixture();

    fixture.getCategories.mockResolvedValue({
      count: 10,
      items: fixture.categories,
    });

    await fixture.service.run({
      productLimit: 0,
      categoryLimit: 10,
    });

    expect(fixture.ingest).not.toHaveBeenCalled();

    expect(fixture.finish).toHaveBeenCalledWith(JOB_ID, 'CATALOG_SCAN_INCONSISTENT');
  });

  it('rejects duplicate selected source identities', async () => {
    const fixture = createFixture();

    const product = createProduct('aaaaaaaaaaaaaaaaaaaaaaaa');

    fixture.scanProducts.mockResolvedValue({
      complete: true,
      totalProducts: 2,
      pagesFetched: 1,
      items: [product, product],
    });

    await fixture.service.run({
      productLimit: 2,
      categoryLimit: 0,
    });

    expect(fixture.ingest).not.toHaveBeenCalled();

    expect(fixture.finish).toHaveBeenCalledWith(JOB_ID, 'CATALOG_SCAN_INCONSISTENT');
  });

  it('records each returned ingestion outcome', async () => {
    const fixture = createFixture();

    fixture.ingest
      .mockResolvedValueOnce({
        outcome: 'unchanged',
        sourceId: SOURCE_ID,
        documentId: DOCUMENT_ID,
        revision: 1,
      })
      .mockResolvedValueOnce({
        outcome: 'stale',
        sourceId: SOURCE_ID,
        documentId: null,
        revision: null,
      })
      .mockResolvedValueOnce({
        outcome: 'conflict',
        sourceId: SOURCE_ID,
        documentId: null,
        revision: null,
      });

    await fixture.service.run({
      productLimit: 3,
      categoryLimit: 0,
    });

    expect(fixture.recordOutcome.mock.calls).toEqual([
      [JOB_ID, 'unchanged'],
      [JOB_ID, 'stale'],
      [JOB_ID, 'conflict'],
    ]);
  });

  it('records a malformed document and continues', async () => {
    const fixture = createFixture();

    fixture.ingest.mockRejectedValueOnce(
      new AppError('CATALOG_DOCUMENT_INVALID', 502, 'Invalid normalized document'),
    );

    await fixture.service.run({
      productLimit: 2,
      categoryLimit: 0,
    });

    expect(fixture.ingest).toHaveBeenCalledTimes(2);

    expect(fixture.recordOutcome.mock.calls).toEqual([
      [JOB_ID, 'failed'],
      [JOB_ID, 'created'],
    ]);

    expect(fixture.finish).toHaveBeenCalledWith(JOB_ID, null);
  });

  it('stops on an unexpected processing failure', async () => {
    const fixture = createFixture();

    fixture.ingest.mockRejectedValueOnce(new Error('Unexpected database failure'));

    await fixture.service.run({
      productLimit: 3,
      categoryLimit: 0,
    });

    expect(fixture.ingest).toHaveBeenCalledOnce();

    expect(fixture.recordOutcome).not.toHaveBeenCalled();

    expect(fixture.finish).toHaveBeenCalledWith(JOB_ID, 'CATALOG_SYNC_PROCESSING_FAILED');
  });

  it('stops when selection persistence is rejected', async () => {
    const fixture = createFixture();

    fixture.setSelection.mockResolvedValue(null);

    await fixture.service.run({
      productLimit: 2,
      categoryLimit: 1,
    });

    expect(fixture.capture).not.toHaveBeenCalled();

    expect(fixture.ingest).not.toHaveBeenCalled();

    expect(fixture.finish).toHaveBeenCalledWith(JOB_ID, 'CATALOG_SYNC_STATE_CONFLICT');
  });

  it('stops when a progress transition is rejected', async () => {
    const fixture = createFixture();

    fixture.recordOutcome.mockResolvedValue(null);

    await fixture.service.run({
      productLimit: 2,
      categoryLimit: 0,
    });

    expect(fixture.ingest).toHaveBeenCalledOnce();

    expect(fixture.finish).toHaveBeenCalledWith(JOB_ID, 'CATALOG_SYNC_STATE_CONFLICT');
  });

  it('rejects a failed finalization instead of reporting success', async () => {
    const fixture = createFixture();

    fixture.finish.mockResolvedValue(null);

    await expect(
      fixture.service.run({
        productLimit: 1,
        categoryLimit: 0,
      }),
    ).rejects.toThrow('Catalogue synchronization job transition rejected');
  });

  it('does not call Taans when durable job creation fails', async () => {
    const fixture = createFixture();

    fixture.create.mockRejectedValue(new Error('Job creation failed'));

    await expect(
      fixture.service.run({
        productLimit: 1,
        categoryLimit: 1,
      }),
    ).rejects.toThrow('Job creation failed');

    expect(fixture.getCategories).not.toHaveBeenCalled();

    expect(fixture.scanProducts).not.toHaveBeenCalled();

    expect(fixture.ingest).not.toHaveBeenCalled();

    expect(fixture.finish).not.toHaveBeenCalled();
  });
});

describe('Catalogue synchronization snapshot integration', () => {
  it('stops ingestion when snapshot persistence fails', async () => {
    const fixture = createFixture();

    fixture.capture.mockRejectedValue(new Error('Unexpected storage failure'));

    await fixture.service.run({
      productLimit: 2,
      categoryLimit: 1,
    });

    expect(fixture.setSelection).toHaveBeenCalledOnce();

    expect(fixture.capture).toHaveBeenCalledOnce();

    expect(fixture.ingest).not.toHaveBeenCalled();

    expect(fixture.recordOutcome).not.toHaveBeenCalled();

    expect(fixture.getTransactionCount()).toBe(0);

    expect(fixture.finish).toHaveBeenCalledWith(JOB_ID, 'CATALOG_SYNC_SNAPSHOT_FAILED');
  });

  it('normalizes snapshot errors to a safe stage-specific failure code', async () => {
    const fixture = createFixture();

    fixture.capture.mockRejectedValue(
      new AppError('CATALOG_SCAN_TIMEOUT', 504, 'Unexpected snapshot failure'),
    );

    await fixture.service.run({
      productLimit: 1,
      categoryLimit: 0,
    });

    expect(fixture.ingest).not.toHaveBeenCalled();

    expect(fixture.recordOutcome).not.toHaveBeenCalled();

    expect(fixture.finish).toHaveBeenCalledWith(JOB_ID, 'CATALOG_SYNC_SNAPSHOT_FAILED');
  });
});

describe('Catalogue Kafka message handler', () => {
  function createMessageFixture() {
    const event = createCatalogSyncRequestedEvent(JOB_ID, 'request-123');

    const claimed = createJob();

    const completed: CatalogSyncJob = {
      ...claimed,
      status: 'completed',
      finishedAt: new Date(TIMESTAMP),
    };

    const claimQueued = vi.fn<CatalogSyncJobRepository['claimQueued']>().mockResolvedValue(claimed);

    const findById = vi.fn<CatalogSyncJobRepository['findById']>().mockResolvedValue(completed);

    const runClaimedJob = vi.fn<CatalogSyncService['runClaimedJob']>().mockResolvedValue(completed);

    const finishInterrupted = vi
      .fn<CatalogSyncJobRepository['finishInterrupted']>()
      .mockResolvedValue({
        ...completed,
        status: 'failed',
        failureCode: 'CATALOG_SYNC_WORKER_INTERRUPTED',
      });

    const jobs = {
      claimQueued,
      findById,
      finishInterrupted,
    };
    const service = { runClaimedJob };

    const findJobId = vi.fn<ProcessedEventRepository['findJobId']>().mockResolvedValue(null);

    const finalize = vi
      .fn<(event: CatalogSyncRequestedEvent) => Promise<void>>()
      .mockResolvedValue(undefined);

    const processed = { findJobId };

    const consumerGroup = 'knowledge.ingestion.worker.v1';

    const key = Buffer.from(event.aggregateKey);
    const value = Buffer.from(JSON.stringify(event));

    return {
      claimed,
      completed,
      claimQueued,
      findById,
      runClaimedJob,
      finishInterrupted,
      event,
      findJobId,
      finalize,
      processed,
      consumerGroup,
      jobs,
      service,
      key,
      value,
      execute: () =>
        handleCatalogSyncMessage(
          parseCatalogSyncMessage(key, value),
          jobs,
          service,
          processed,
          consumerGroup,
          finalize,
        ),
    };
  }

  it('claims and executes a valid queued job', async () => {
    const fixture = createMessageFixture();

    expect(await fixture.execute()).toEqual(fixture.completed);

    expect(fixture.claimQueued).toHaveBeenCalledWith(JOB_ID);
    expect(fixture.runClaimedJob).toHaveBeenCalledWith(fixture.claimed);
    expect(fixture.findById).not.toHaveBeenCalled();

    expect(fixture.finalize).toHaveBeenCalledWith(fixture.event);
  });

  it.each(['completed', 'partial', 'failed'] as const)(
    'does not execute a duplicate event for a %s job',
    async (status) => {
      const fixture = createMessageFixture();

      fixture.claimQueued.mockResolvedValue(null);

      fixture.findById.mockResolvedValue({
        ...fixture.completed,
        status,
        failureCode: status === 'completed' ? null : 'CATALOG_SYNC_PROCESSING_FAILED',
      });

      const result = await fixture.execute();

      expect(result.status).toBe(status);

      expect(fixture.finalize).toHaveBeenCalledWith(fixture.event);
      expect(fixture.runClaimedJob).not.toHaveBeenCalled();
    },
  );

  it('recovers interrupted jobs under exclusive ownership', async () => {
    const fixture = createMessageFixture();

    fixture.claimQueued.mockResolvedValue(null);
    fixture.findById.mockResolvedValue(fixture.claimed);

    const result = await fixture.execute();

    expect(result.status).toBe('failed');

    expect(result.failureCode).toBe('CATALOG_SYNC_WORKER_INTERRUPTED');

    expect(fixture.finishInterrupted).toHaveBeenCalledWith(JOB_ID, fixture.event.eventId);

    expect(fixture.runClaimedJob).not.toHaveBeenCalled();

    expect(fixture.finalize).toHaveBeenCalledWith(fixture.event);
  });

  it('does not acknowledge rejected interruption recovery', async () => {
    const fixture = createMessageFixture();

    fixture.claimQueued.mockResolvedValue(null);
    fixture.findById.mockResolvedValue(fixture.claimed);
    fixture.finishInterrupted.mockResolvedValue(null);

    await expect(fixture.execute()).rejects.toMatchObject({
      code: 'CATALOG_SYNC_STATE_CONFLICT',
    });

    expect(fixture.finalize).not.toHaveBeenCalled();
  });

  it('rejects an unknown job', async () => {
    const fixture = createMessageFixture();

    fixture.claimQueued.mockResolvedValue(null);
    fixture.findById.mockResolvedValue(null);

    await expect(fixture.execute()).rejects.toMatchObject({
      code: 'CATALOG_SYNC_JOB_NOT_FOUND',
    });

    expect(fixture.runClaimedJob).not.toHaveBeenCalled();
  });

  it('rejects invalid message content before database access', () => {
    const fixture = createMessageFixture();

    for (const value of [null, Buffer.from('invalid JSON'), Buffer.alloc(4097)]) {
      expect(() => parseCatalogSyncMessage(fixture.key, value)).toThrow(
        'Invalid catalogue synchronization message',
      );
    }

    expect(fixture.claimQueued).not.toHaveBeenCalled();
  });

  it('rejects an incorrect Kafka message key', () => {
    const fixture = createMessageFixture();

    expect(() => parseCatalogSyncMessage(Buffer.from('incorrect-key'), fixture.value)).toThrow(
      'Invalid catalogue synchronization message',
    );

    expect(fixture.claimQueued).not.toHaveBeenCalled();
  });

  it('propagates processing failures without reporting completion', async () => {
    const fixture = createMessageFixture();

    fixture.runClaimedJob.mockRejectedValue(new Error('Synthetic processing failure'));

    await expect(fixture.execute()).rejects.toThrow('Synthetic processing failure');

    expect(fixture.finalize).not.toHaveBeenCalled();
  });

  it('skips processing for a durably recorded event', async () => {
    const fixture = createMessageFixture();

    fixture.findJobId.mockResolvedValue(JOB_ID);

    expect(await fixture.execute()).toEqual(fixture.completed);

    expect(fixture.claimQueued).not.toHaveBeenCalled();
    expect(fixture.runClaimedJob).not.toHaveBeenCalled();
    expect(fixture.finalize).not.toHaveBeenCalled();
  });

  it('rejects an event identity associated with another job', async () => {
    const fixture = createMessageFixture();

    fixture.findJobId.mockResolvedValue('99999999-9999-4999-8999-999999999999');

    await expect(fixture.execute()).rejects.toMatchObject({
      code: 'CATALOG_EVENT_INVALID',
    });

    expect(fixture.claimQueued).not.toHaveBeenCalled();
    expect(fixture.runClaimedJob).not.toHaveBeenCalled();
  });

  it('rejects completion when atomic outcome persistence fails', async () => {
    const fixture = createMessageFixture();

    fixture.finalize.mockRejectedValue(new Error('Processed event persistence failed'));

    await expect(fixture.execute()).rejects.toThrow('Processed event persistence failed');

    expect(fixture.runClaimedJob).toHaveBeenCalledOnce();
  });

  it('does not record a nonterminal job as processed', async () => {
    const fixture = createMessageFixture();

    fixture.runClaimedJob.mockResolvedValue(fixture.claimed);

    await expect(fixture.execute()).rejects.toMatchObject({
      code: 'CATALOG_SYNC_STATE_CONFLICT',
    });

    expect(fixture.finalize).not.toHaveBeenCalled();
  });
});

describe('Asynchronous catalogue sync requests', () => {
  function createRequestFixture() {
    const job: CatalogSyncJob = {
      ...createJob(),
      status: 'queued',
      productLimit: 5,
      categoryLimit: 3,
    };

    const create = vi.spyOn(CatalogSyncJobRepository.prototype, 'create').mockResolvedValue(job);

    const findById = vi
      .spyOn(CatalogSyncJobRepository.prototype, 'findById')
      .mockResolvedValue(job);

    const enqueue = vi
      .spyOn(EventOutboxRepository.prototype, 'enqueue')
      .mockResolvedValue(undefined);

    const executor: PostgresQueryExecutor = {
      query: () => Promise.reject(new Error('Unexpected database query')),
    };

    const startTransaction = vi.fn<() => void>();

    const database: Pick<PostgresDatabase, 'query' | 'withTransaction'> = {
      ...executor,
      withTransaction: (work) => {
        startTransaction();

        return work(executor);
      },
    };

    const service = new CatalogSyncRequestService(database);

    return { job, create, findById, enqueue, startTransaction, service };
  }

  it('creates a queued job and outbox event in one transaction', async () => {
    const fixture = createRequestFixture();

    fixture.enqueue.mockImplementation((event: CatalogSyncRequestedEvent) => {
      expect(fixture.startTransaction).toHaveBeenCalledOnce();
      expect(fixture.create).toHaveBeenCalledWith({ productLimit: 5, categoryLimit: 3 }, 'queued');

      expect(event.eventType).toBe('catalog.sync.requested');
      expect(event.payload.jobId).toBe(JOB_ID);
      expect(event.correlationId).toBe('request-123');

      return Promise.resolve();
    });

    expect(await fixture.service.submit({}, 'request-123')).toEqual(fixture.job);

    expect(fixture.enqueue).toHaveBeenCalledOnce();
  });

  it.each([
    { productLimit: 0, categoryLimit: 0 },
    { productLimit: 6, categoryLimit: 0 },
    { productLimit: 0, categoryLimit: 4 },
    { productLimit: '1' },
    { accessToken: 'synthetic-token' },
  ])('rejects invalid requests before creating jobs', async (input) => {
    const fixture = createRequestFixture();

    await expect(fixture.service.submit(input, 'request-123')).rejects.toMatchObject({
      code: 'CATALOG_SYNC_INVALID_LIMIT',
    });

    expect(fixture.create).not.toHaveBeenCalled();
    expect(fixture.enqueue).not.toHaveBeenCalled();
  });

  it('does not enqueue when database job creation fails', async () => {
    const fixture = createRequestFixture();

    fixture.create.mockRejectedValue(new Error('Database unavailable'));

    await expect(fixture.service.submit({}, 'request-123')).rejects.toThrow('Database unavailable');

    expect(fixture.enqueue).not.toHaveBeenCalled();
  });

  it('does not report successful submission when outbox persistence fails', async () => {
    const fixture = createRequestFixture();

    fixture.enqueue.mockRejectedValue(new Error('Outbox unavailable'));

    await expect(fixture.service.submit({}, 'request-123')).rejects.toThrow('Outbox unavailable');

    expect(fixture.create).toHaveBeenCalledOnce();
  });

  it('retrieves an existing job', async () => {
    const fixture = createRequestFixture();

    expect(await fixture.service.getById(JOB_ID)).toEqual(fixture.job);

    expect(fixture.findById).toHaveBeenCalledWith(JOB_ID);
  });

  it('rejects an unknown job', async () => {
    const fixture = createRequestFixture();

    fixture.findById.mockResolvedValue(null);

    await expect(fixture.service.getById(JOB_ID)).rejects.toMatchObject({
      code: 'CATALOG_SYNC_JOB_NOT_FOUND',
    });
  });

  it('rejects an invalid job ID before database access', async () => {
    const fixture = createRequestFixture();

    await expect(fixture.service.getById('invalid')).rejects.toMatchObject({
      code: 'CATALOG_SYNC_INVALID_JOB_ID',
    });

    expect(fixture.findById).not.toHaveBeenCalled();
  });
});
