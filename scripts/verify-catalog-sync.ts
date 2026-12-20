import assert from 'node:assert/strict';

import type { QueryResult, QueryResultRow } from 'pg';

import type { PostgresQueryExecutor } from '../src/integrations/postgres/postgres.transaction.js';

import type { SnapshotReference } from '../src/integrations/storage/snapshot-storage.types.js';

import { randomBytes } from 'node:crypto';

import { mkdtemp, rm } from 'node:fs/promises';

import { tmpdir } from 'node:os';

import { join } from 'node:path';

import { z } from 'zod';

import { parseEnv } from '../src/config/env.js';

import { parsePostgresEnv } from '../src/config/postgres-env.js';

import { createPostgresDatabase } from '../src/integrations/postgres/postgres.database.js';

import { LocalSnapshotStorage } from '../src/integrations/storage/local-snapshot-storage.js';

import type {
  CatalogProductDto,
  CatalogCategoryDto,
} from '../src/integrations/taans/catalog.types.js';

import {
  CatalogSyncService,
  type CatalogSyncReader,
} from '../src/modules/knowledge/ingestion/catalog-sync.service.js';

import { assertCatalogVerificationAccess } from './catalog-verification.config.js';

import { CatalogSnapshotRepository } from '../src/modules/knowledge/snapshots/catalog-snapshot.repository.js';

import { CatalogSnapshotService } from '../src/modules/knowledge/snapshots/catalog-snapshot.service.js';

import { buildCatalogSnapshot } from '../src/modules/knowledge/snapshots/catalog-snapshot.builder.js';

import { SourceRepository } from '../src/modules/knowledge/sources/source.repository.js';

import { DocumentRepository } from '../src/modules/knowledge/documents/document.repository.js';

import { AppError } from '../src/shared/errors/app-error.js';

import { createLogger } from '../src/shared/logger/logger.js';

function createProduct(externalId: string): CatalogProductDto {
  return {
    sourceSystem: 'taans',
    entityType: 'product',
    externalId,
    sourceUpdatedAt: '2026-01-01T10:00:00.000Z',
    status: 'active',

    knowledge: {
      name: 'Verification cotton shirt',
      slug: `verification-shirt-${externalId}`,
      description: 'Comfortable cotton shirt',
      shortDescription: 'Cotton casual wear',
      brand: 'Verification brand',

      category: null,
      subCategoryIds: [],

      tags: ['cotton', 'casual'],

      attributes: {
        colors: ['blue'],
        sizes: ['M', 'L'],
        materials: ['cotton'],
      },

      variantOptions: [],
    },

    commerce: {
      price: 999,
      salePrice: null,
      currency: 'INR',
      stock: 20,
      variants: [],
    },
  };
}

function createCategory(externalId: string): CatalogCategoryDto {
  return {
    sourceSystem: 'taans',
    entityType: 'category',
    externalId,
    sourceUpdatedAt: '2026-01-01T10:00:00.000Z',
    status: 'active',

    knowledge: {
      name: 'Verification clothing',
      slug: `verification-category-${externalId}`,
      description: 'Synthetic clothing category',
      parentCategories: [],
      level: 0,
    },
  };
}

function createReader(
  products: CatalogProductDto[],
  categories: CatalogCategoryDto[],
): CatalogSyncReader {
  return {
    scanProducts: () =>
      Promise.resolve({
        complete: true,
        totalProducts: products.length,
        pagesFetched: 1,
        items: products,
      }),

    getCategories: () =>
      Promise.resolve({
        count: categories.length,
        items: categories,
      }),
  };
}

async function main(): Promise<void> {
  const environment = parseEnv(process.env);

  const postgres = parsePostgresEnv(process.env, environment.NODE_ENV);

  const expectedDatabase = assertCatalogVerificationAccess(environment, postgres);

  const snapshotDirectory = await mkdtemp(join(tmpdir(), 'knowledge-catalog-sync-'));

  const database = createPostgresDatabase(postgres, createLogger(environment));

  const storage = new LocalSnapshotStorage(snapshotDirectory);

  const snapshotRepository = new CatalogSnapshotRepository(database);

  const snapshots = new CatalogSnapshotService(storage, snapshotRepository);

  const sources = new SourceRepository(database);

  const documents = new DocumentRepository(database);

  const product = createProduct(randomBytes(12).toString('hex'));

  const category = createCategory(randomBytes(12).toString('hex'));

  const jobIds = new Set<string>();

  let fixtureIdsVerified = false;

  async function executeSync(
    reader: CatalogSyncReader,
    snapshotWriter: Pick<CatalogSnapshotService, 'capture'> = snapshots,
    syncDatabase: ConstructorParameters<typeof CatalogSyncService>[0] = database,
  ) {
    const service = new CatalogSyncService(syncDatabase, reader, {
      capture: (jobId, entities) => {
        jobIds.add(jobId);

        return snapshotWriter.capture(jobId, entities);
      },
    });

    const job = await service.run({
      productLimit: 1,
      categoryLimit: 1,
    });

    jobIds.add(job.id);

    return job;
  }

  async function runSuccessfulSync(
    products: CatalogProductDto[],
    categories: CatalogCategoryDto[],
  ) {
    const job = await executeSync(createReader(products, categories));

    assert.equal(job.status, 'completed');

    assert.equal(job.selectedProductCount, products.length);

    assert.equal(job.selectedCategoryCount, categories.length);

    assert.equal(job.processedCount, products.length + categories.length);

    const verified = await snapshots.readVerified(job.id);

    assert.ok(verified);

    assert.equal(verified.record.jobId, job.id);

    const decoded: unknown = JSON.parse(Buffer.from(verified.bytes).toString('utf8'));

    const { capturedAt } = z
      .object({
        capturedAt: z.string(),
      })
      .parse(decoded);

    assert.ok(Number.isFinite(Date.parse(capturedAt)));

    const expected = buildCatalogSnapshot(
      job.id,
      [...categories, ...products],
      new Date(capturedAt),
    );

    assert.deepEqual(decoded, expected);

    return job;
  }

  try {
    const connection = await database.query<{
      database_name: string;
      database_user: string;
    }>(`
      SELECT
        current_database() AS database_name,
        current_user AS database_user
    `);

    assert.equal(connection.rows[0]?.database_name, expectedDatabase);

    assert.equal(connection.rows[0]?.database_user, 'knowledge_app');

    assert.equal(await sources.findByIdentity(product), null);

    assert.equal(await sources.findByIdentity(category), null);

    fixtureIdsVerified = true;

    console.log('PASS: Local database and isolated fixtures verified');

    // Scenario 1:
    // Initial product and category ingestion.

    const first = await runSuccessfulSync([product], [category]);

    assert.equal(first.createdCount, 2);
    assert.equal(first.unchangedCount, 0);

    const productSource = await sources.findByIdentity(product);

    const categorySource = await sources.findByIdentity(category);

    assert.ok(productSource);
    assert.ok(categorySource);

    const firstProductDocument = await documents.findLatestBySourceId(productSource.id);

    const firstCategoryDocument = await documents.findLatestBySourceId(categorySource.id);

    assert.ok(firstProductDocument);
    assert.ok(firstCategoryDocument);

    assert.equal(firstProductDocument.revision, 1);
    assert.equal(firstCategoryDocument.revision, 1);

    assert.equal(firstProductDocument.isCurrent, false);
    assert.equal(firstCategoryDocument.isCurrent, false);

    console.log('PASS: Product and category sources created');

    console.log('PASS: Initial draft revisions persisted');

    console.log('PASS: Snapshot stored and verified');

    // Scenario 2:
    // Repeat identical catalogue snapshot.

    const repeated = await runSuccessfulSync([product], [category]);

    assert.notEqual(repeated.id, first.id);

    assert.equal(repeated.createdCount, 0);
    assert.equal(repeated.unchangedCount, 2);

    const repeatedProduct = await documents.findLatestBySourceId(productSource.id);

    assert.equal(repeatedProduct?.id, firstProductDocument.id);

    console.log('PASS: Repeated synchronization is idempotent');

    console.log('PASS: Separate job snapshots preserve document identity');

    // Scenario 3:
    // Price and stock changes must not create documents.

    const commerceUpdated: CatalogProductDto = {
      ...product,

      sourceUpdatedAt: '2026-01-02T10:00:00.000Z',

      commerce: {
        ...product.commerce,
        price: 1199,
        stock: 15,
      },
    };

    const commerceJob = await runSuccessfulSync([commerceUpdated], [category]);

    assert.equal(commerceJob.createdCount, 0);
    assert.equal(commerceJob.unchangedCount, 2);

    const refreshedSource = await sources.findByIdentity(product);

    assert.equal(refreshedSource?.sourceUpdatedAt?.toISOString(), commerceUpdated.sourceUpdatedAt);

    const commerceDocument = await documents.findLatestBySourceId(productSource.id);

    assert.equal(commerceDocument?.id, firstProductDocument.id);

    assert.equal(commerceDocument?.contentHash, firstProductDocument.contentHash);

    console.log('PASS: Commerce-only change refreshed source freshness');

    console.log('PASS: Commerce-only change preserved document hash');

    // Scenario 4:
    // Searchable content changes create a new revision.

    const knowledgeUpdated: CatalogProductDto = {
      ...commerceUpdated,

      sourceUpdatedAt: '2026-01-03T10:00:00.000Z',

      knowledge: {
        ...commerceUpdated.knowledge,
        description: 'Updated breathable cotton shirt',
      },
    };

    const changedJob = await runSuccessfulSync([knowledgeUpdated], [category]);

    assert.equal(changedJob.createdCount, 1);
    assert.equal(changedJob.unchangedCount, 1);

    const changedDocument = await documents.findLatestBySourceId(productSource.id);

    assert.ok(changedDocument);

    assert.equal(changedDocument.revision, 2);

    assert.notEqual(changedDocument.id, firstProductDocument.id);

    assert.notEqual(changedDocument.contentHash, firstProductDocument.contentHash);

    assert.equal(changedDocument.isCurrent, false);

    assert.ok(await documents.findById(firstProductDocument.id));

    console.log('PASS: Changed knowledge created revision 2');

    console.log('PASS: Previous document revision preserved');

    // Scenario 5:
    // A verified empty scan must not delete sources.

    const emptyJob = await runSuccessfulSync([], []);

    assert.equal(emptyJob.selectedCount, 0);
    assert.equal(emptyJob.processedCount, 0);

    const preservedProduct = await sources.findByIdentity(product);

    const preservedCategory = await sources.findByIdentity(category);

    assert.equal(preservedProduct?.status, 'active');
    assert.equal(preservedCategory?.status, 'active');

    assert.equal(preservedProduct?.id, productSource.id);

    assert.equal(preservedCategory?.id, categorySource.id);

    console.log('PASS: Empty scan did not delete existing sources');

    const revisions = await database.query<{
      count: number;
    }>(
      `
        SELECT COUNT(*)::integer AS count
        FROM knowledge.documents
        WHERE source_id = ANY($1::uuid[])
      `,
      [[productSource.id, categorySource.id]],
    );

    assert.equal(revisions.rows[0]?.count, 3);

    console.log('PASS: Exactly three document revisions persisted');

    console.log('All 5 successful catalogue sync scenarios passed');

    // Failure isolation helper.

    async function assertExistingDataPreserved(): Promise<void> {
      assert.ok(productSource);
      assert.ok(categorySource);
      assert.ok(changedDocument);
      assert.ok(firstCategoryDocument);

      const foundProduct = await sources.findByIdentity(product);

      const foundCategory = await sources.findByIdentity(category);

      assert.equal(foundProduct?.id, productSource.id);
      assert.equal(foundCategory?.id, categorySource.id);

      assert.equal(foundProduct?.status, 'active');
      assert.equal(foundCategory?.status, 'active');

      assert.equal(foundProduct?.sourceUpdatedAt?.toISOString(), knowledgeUpdated.sourceUpdatedAt);

      assert.equal(foundCategory?.sourceUpdatedAt?.toISOString(), category.sourceUpdatedAt);

      const latestProduct = await documents.findLatestBySourceId(productSource.id);

      const latestCategory = await documents.findLatestBySourceId(categorySource.id);

      assert.equal(latestProduct?.id, changedDocument.id);

      assert.equal(latestProduct?.revision, 2);

      assert.equal(latestCategory?.id, firstCategoryDocument.id);

      assert.equal(latestCategory?.revision, 1);
    }

    // Scenario 6:
    // Malformed catalogue record does not prevent
    // another valid record from being processed.

    const malformed: CatalogProductDto = {
      ...knowledgeUpdated,
      sourceUpdatedAt: 'invalid-timestamp',
    };

    const malformedJob = await executeSync(createReader([malformed], [category]));

    assert.equal(malformedJob.status, 'partial');
    assert.equal(malformedJob.selectedCount, 2);
    assert.equal(malformedJob.processedCount, 2);
    assert.equal(malformedJob.failedCount, 1);
    assert.equal(malformedJob.unchangedCount, 1);
    assert.equal(malformedJob.createdCount, 0);

    const malformedSnapshot = await snapshots.readVerified(malformedJob.id);

    assert.ok(malformedSnapshot);

    const malformedPayload: unknown = JSON.parse(
      Buffer.from(malformedSnapshot.bytes).toString('utf8'),
    );

    const parsedMalformed = z
      .object({
        rejectedCount: z.number(),
        records: z.array(
          z.object({
            source: z.object({
              entityType: z.literal('category'),
            }),
          }),
        ),
      })
      .parse(malformedPayload);

    assert.equal(parsedMalformed.rejectedCount, 1);

    assert.equal(parsedMalformed.records.length, 1);

    await assertExistingDataPreserved();

    console.log('PASS: Malformed product rejected');

    console.log('PASS: Valid category processed despite malformed product');

    console.log('PASS: Invalid record excluded from snapshot content');

    // Scenario 7:
    // Product pagination failure must prevent
    // previously fetched categories from being ingested.

    const updatedCategory: CatalogCategoryDto = {
      ...category,

      sourceUpdatedAt: '2026-01-04T10:00:00.000Z',

      knowledge: {
        ...category.knowledge,

        description: 'Category change that must not be persisted',
      },
    };

    const paginationJob = await executeSync({
      ...createReader([], [updatedCategory]),

      scanProducts: () =>
        Promise.reject(
          new AppError('CATALOG_SCAN_INCONSISTENT', 502, 'Injected pagination failure'),
        ),
    });

    assert.equal(paginationJob.status, 'failed');

    assert.equal(paginationJob.selectionReady, false);

    assert.equal(paginationJob.processedCount, 0);

    assert.equal(paginationJob.failureCode, 'CATALOG_SCAN_INCONSISTENT');

    assert.equal(await snapshotRepository.findByJobId(paginationJob.id), null);

    await assertExistingDataPreserved();

    console.log('PASS: Failed pagination prevented ingestion');

    console.log('PASS: Previously fetched category remained unchanged');

    console.log('PASS: Incomplete scan did not create a snapshot');

    const nextProduct: CatalogProductDto = {
      ...knowledgeUpdated,

      sourceUpdatedAt: '2026-01-04T10:00:00.000Z',

      knowledge: {
        ...knowledgeUpdated.knowledge,

        description: 'Product change that must not be persisted',
      },
    };

    // Scenario 8:
    // Inject snapshot storage failure.

    const failingStorage = new CatalogSnapshotService(
      {
        put: () =>
          Promise.reject(
            new AppError('SNAPSHOT_STORAGE_WRITE_FAILED', 500, 'Injected storage failure'),
          ),

        get: (reference) => storage.get(reference),
      },
      snapshotRepository,
    );

    const storageFailure = await executeSync(createReader([nextProduct], []), failingStorage);

    assert.equal(storageFailure.status, 'failed');

    assert.equal(storageFailure.selectionReady, true);

    assert.equal(storageFailure.processedCount, 0);

    assert.equal(storageFailure.failureCode, 'CATALOG_SYNC_SNAPSHOT_FAILED');

    assert.equal(await snapshotRepository.findByJobId(storageFailure.id), null);

    await assertExistingDataPreserved();

    console.log('PASS: Snapshot storage failure prevented ingestion');

    // Scenario 9:
    // File successfully stored but PostgreSQL
    // snapshot reference creation fails.

    const orphanReferences: SnapshotReference[] = [];

    const failingReference = new CatalogSnapshotService(storage, {
      create: (_jobId, reference) => {
        orphanReferences.push(reference);

        return Promise.reject(
          new AppError('DATABASE_WRITE_FAILED', 500, 'Injected snapshot reference failure'),
        );
      },

      findByJobId: (jobId) => snapshotRepository.findByJobId(jobId),
    });

    const referenceFailure = await executeSync(createReader([nextProduct], []), failingReference);

    assert.equal(referenceFailure.status, 'failed');

    assert.equal(referenceFailure.processedCount, 0);

    assert.equal(referenceFailure.failureCode, 'CATALOG_SYNC_SNAPSHOT_FAILED');

    assert.equal(await snapshotRepository.findByJobId(referenceFailure.id), null);

    assert.equal(orphanReferences.length, 1);

    const orphan = orphanReferences[0];

    assert.ok(orphan);

    const orphanBytes = await storage.get(orphan);

    assert.ok(orphanBytes);

    assert.equal(orphanBytes.byteLength, orphan.sizeBytes);

    await assertExistingDataPreserved();

    console.log('PASS: Reference creation failure prevented ingestion');

    console.log('PASS: Orphan snapshot preserved for reconciliation');

    // Scenario 10:
    // Execute real ingestion and real progress update,
    // then inject failure before COMMIT.

    let transactionStateObserved = false;

    const rollbackJobIds: string[] = [];

    const rollbackWriter: Pick<CatalogSnapshotService, 'capture'> = {
      capture: (jobId, entities) => {
        rollbackJobIds.push(jobId);

        return snapshots.capture(jobId, entities);
      },
    };

    const rollbackDatabase = {
      query<Row extends QueryResultRow>(
        statement: string,
        values: readonly unknown[] = [],
      ): Promise<QueryResult<Row>> {
        return database.query<Row>(statement, values);
      },

      withTransaction<T>(work: (transaction: PostgresQueryExecutor) => Promise<T>): Promise<T> {
        return database.withTransaction<T>(async (transaction) => {
          await work(transaction);

          const transactionalSources = new SourceRepository(transaction);

          const transactionalDocuments = new DocumentRepository(transaction);

          const updatedSource = await transactionalSources.findByIdentity(nextProduct);

          assert.equal(updatedSource?.sourceUpdatedAt?.toISOString(), nextProduct.sourceUpdatedAt);

          const draft = await transactionalDocuments.findLatestBySourceId(productSource.id);

          assert.ok(draft);
          assert.equal(draft.revision, 3);
          assert.equal(draft.isCurrent, false);

          const rollbackJobId = rollbackJobIds[0];

          assert.ok(rollbackJobId);

          const progress = await transaction.query<{
            created_count: number;
            processed_count: number;
          }>(
            `
                SELECT
                  created_count,
                  processed_count
                FROM knowledge.catalog_sync_jobs
                WHERE id = $1
              `,
            [rollbackJobId],
          );

          assert.equal(progress.rows[0]?.created_count, 1);

          assert.equal(progress.rows[0]?.processed_count, 1);

          transactionStateObserved = true;

          throw new Error('Injected failure before transaction commit');
        });
      },
    };

    const rollbackJob = await executeSync(
      createReader([nextProduct], []),
      rollbackWriter,
      rollbackDatabase,
    );

    assert.equal(transactionStateObserved, true);

    assert.equal(rollbackJob.status, 'failed');

    assert.equal(rollbackJob.failureCode, 'CATALOG_SYNC_PROCESSING_FAILED');

    assert.equal(rollbackJob.createdCount, 0);
    assert.equal(rollbackJob.processedCount, 0);

    assert.ok(await snapshots.readVerified(rollbackJob.id));

    await assertExistingDataPreserved();

    console.log('PASS: Source, draft and progress existed inside transaction');

    console.log('PASS: Forced transaction failure rolled back source freshness');

    console.log('PASS: Forced transaction failure rolled back document revision');

    console.log('PASS: Forced transaction failure rolled back job progress');

    console.log('PASS: Failed processing retained its verified snapshot');

    const finalRevisions = await database.query<{
      count: number;
    }>(
      `
        SELECT COUNT(*)::integer AS count
        FROM knowledge.documents
        WHERE source_id = ANY($1::uuid[])
      `,
      [[productSource.id, categorySource.id]],
    );

    assert.equal(finalRevisions.rows[0]?.count, 3);

    console.log('PASS: No unexpected document revisions persisted');

    console.log('All 10 end-to-end catalogue sync scenarios passed');
  } finally {
    let cleanupCompleted = false;

    try {
      await database.withTransaction(async (transaction) => {
        const ids = [...jobIds];

        if (ids.length > 0) {
          await transaction.query(
            `
                DELETE FROM knowledge.catalog_sync_snapshots
                WHERE job_id = ANY($1::uuid[])
              `,
            [ids],
          );

          await transaction.query(
            `
                DELETE FROM knowledge.catalog_sync_jobs
                WHERE id = ANY($1::uuid[])
              `,
            [ids],
          );
        }

        if (fixtureIdsVerified) {
          await transaction.query(
            `
                DELETE FROM knowledge.sources
                WHERE source_system = 'taans'
                  AND (
                    (
                      entity_type = 'product'
                      AND external_id = $1
                    )
                    OR
                    (
                      entity_type = 'category'
                      AND external_id = $2
                    )
                  )
              `,
            [product.externalId, category.externalId],
          );
        }
      });

      cleanupCompleted = true;

      console.log('PASS: Temporary database fixtures removed');
    } finally {
      try {
        await database.close();

        console.log('PASS: PostgreSQL pool closed');
      } finally {
        if (cleanupCompleted) {
          await rm(snapshotDirectory, {
            recursive: true,
            force: true,
          });

          console.log('PASS: Temporary snapshot directory removed');
        } else {
          console.error('Temporary snapshot directory preserved for reconciliation', {
            directory: snapshotDirectory,
          });
        }
      }
    }
  }
}

main().catch((error: unknown) => {
  if (error instanceof AppError) {
    console.error('Catalogue synchronization verification failed', { code: error.code });
  } else if (error instanceof assert.AssertionError) {
    console.error(error.message);
  } else {
    console.error('Unexpected catalogue synchronization verification failure');
  }

  process.exitCode = 1;
});
