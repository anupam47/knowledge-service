import assert from 'node:assert/strict';

import { parseEnv } from '../src/config/env.js';

import { parsePostgresEnv } from '../src/config/postgres-env.js';

import { assertCatalogVerificationAccess } from './catalog-verification.config.js';

import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

import { Pool, type QueryResultRow } from 'pg';

import { PostgresDatabase } from '../src/integrations/postgres/postgres.database.js';

import type { CatalogProductDto } from '../src/integrations/taans/catalog.types.js';

import { CatalogIngestionService } from '../src/modules/knowledge/ingestion/catalog-ingestion.service.js';

import type { CatalogIngestionResult } from '../src/modules/knowledge/ingestion/catalog-ingestion.types.js';

import { SourceRepository } from '../src/modules/knowledge/sources/source.repository.js';

import { DocumentRepository } from '../src/modules/knowledge/documents/document.repository.js';

const T1 = '2026-01-01T10:00:00.000Z';
const T2 = '2026-01-02T10:00:00.000Z';
const T3 = '2026-01-03T10:00:00.000Z';
const T4 = '2026-01-04T10:00:00.000Z';
const T5 = '2026-01-05T10:00:00.000Z';

function verifyCatalogDatabase() {
  const environment = parseEnv(process.env);

  const postgres = parsePostgresEnv(process.env, environment.NODE_ENV);

  const expectedDatabase = assertCatalogVerificationAccess(environment, postgres);

  if (postgres.DATABASE_SSL_MODE !== 'disable') {
    throw new Error('Ingestion verification requires isolated non-TLS PostgreSQL');
  }

  return {
    connectionString: postgres.DATABASE_URL,
    expectedDatabase,
  };
}

function deferred<T>() {
  let resolvePromise: (value: T | PromiseLike<T>) => void = () => {
    throw new Error('Deferred promise not initialized');
  };

  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve;
  });

  return {
    promise,
    resolve: resolvePromise,
  };
}

function createProduct(
  externalId: string,
  sourceUpdatedAt: string,
  description = 'Comfortable cotton fabric',
): CatalogProductDto {
  return {
    sourceSystem: 'taans',
    entityType: 'product',
    externalId,
    sourceUpdatedAt,
    status: 'active',

    knowledge: {
      name: 'Temporary ingestion verification product',
      slug: `ingestion-test-${externalId}`,
      description,
      shortDescription: 'Temporary test record',
      brand: 'Verification Brand',
      category: null,
      subCategoryIds: [],
      tags: ['verification'],

      attributes: {
        colors: ['Blue'],
        sizes: ['M'],
        materials: ['Cotton'],
      },

      variantOptions: [
        {
          color: 'Blue',
          size: 'M',
        },
      ],
    },

    commerce: {
      price: 999,
      salePrice: 799,
      currency: 'INR',
      stock: 10,
      variants: [],
    },
  };
}

async function verifyConcurrentIngestion(
  database: PostgresDatabase,
  service: CatalogIngestionService,
  product: CatalogProductDto,
  applicationName: string,
): Promise<CatalogIngestionResult> {
  const locked = deferred<number>();
  const release = deferred<void>();

  // First transaction creates the source and document,
  // but deliberately holds the transaction open.
  const holder = database.withTransaction(async (transaction) => {
    const transactionalService = new CatalogIngestionService({
      withTransaction: (work) => work(transaction),
    });

    const result = await transactionalService.ingest(product);

    assert.equal(result.outcome, 'created');

    const connection = await transaction.query<{
      pid: number;
    }>('SELECT pg_backend_pid() AS pid');

    const pid = connection.rows[0]?.pid;

    assert.equal(typeof pid, 'number');

    assert.ok(pid !== undefined);

    locked.resolve(pid);

    await release.promise;

    return result;
  });

  // Avoid unhandled rejection while coordinating transactions.
  void holder.catch(() => undefined);

  let contender: Promise<CatalogIngestionResult> | undefined;

  try {
    const holderPid = await Promise.race([
      locked.promise,

      holder.then(() => {
        throw new Error('Lock holder completed before verification');
      }),
    ]);

    // Independent transaction attempts the same ingestion.
    contender = service.ingest(product);

    void contender.catch(() => undefined);

    let blocked = false;

    // Observe the real PostgreSQL blocking relationship.
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const result = await database.query<{
        blocked: boolean;
      }>(
        `
          SELECT EXISTS (
            SELECT 1
            FROM pg_stat_activity AS activity
            WHERE activity.application_name = $1
              AND $2::integer = ANY(
                pg_blocking_pids(activity.pid)
              )
          ) AS blocked
        `,
        [applicationName, holderPid],
      );

      if (result.rows[0]?.blocked === true) {
        blocked = true;
        break;
      }

      await delay(50);
    }

    assert.equal(blocked, true, 'Expected a real PostgreSQL lock wait');

    console.log('PASS: Actual PostgreSQL lock wait verified');
  } finally {
    release.resolve(undefined);

    await Promise.allSettled(contender === undefined ? [holder] : [holder, contender]);
  }

  assert.ok(contender);

  const first = await holder;
  const second = await contender;

  assert.equal(first.outcome, 'created');
  assert.equal(second.outcome, 'unchanged');

  assert.equal(first.sourceId, second.sourceId);
  assert.equal(first.documentId, second.documentId);

  assert.equal(first.revision, 1);
  assert.equal(second.revision, 1);

  console.log('PASS: Concurrent ingestion created only one revision');

  return first;
}

function createFailingService(database: PostgresDatabase): CatalogIngestionService {
  return new CatalogIngestionService({
    withTransaction: (work) =>
      database.withTransaction((transaction) =>
        work({
          query<Row extends QueryResultRow>(statement: string, values: readonly unknown[] = []) {
            if (statement.includes('INSERT INTO knowledge.documents')) {
              const invalidValues = [...values];

              // Force a real PostgreSQL CHECK violation:
              // documents.revision must be greater than zero.
              invalidValues[1] = 0;

              return transaction.query<Row>(statement, invalidValues);
            }

            return transaction.query<Row>(statement, values);
          },
        }),
      ),
  });
}

async function main(): Promise<void> {
  const { connectionString, expectedDatabase } = verifyCatalogDatabase();

  const applicationName = `knowledge-ingestion-${randomBytes(8).toString('hex')}`;

  const pool = new Pool({
    connectionString,
    application_name: applicationName,

    max: 4,

    connectionTimeoutMillis: 3000,
    idleTimeoutMillis: 1000,

    statement_timeout: 10000,
    lock_timeout: 5000,
  });

  pool.on('error', () => {
    console.error('Unexpected PostgreSQL pool error');
  });

  const database = new PostgresDatabase(pool);

  const service = new CatalogIngestionService(database);

  const sources = new SourceRepository(database);
  const documents = new DocumentRepository(database);

  const productId = randomBytes(12).toString('hex');

  const rollbackProductId = randomBytes(12).toString('hex');

  const temporaryIds = [productId, rollbackProductId];

  let cleanupEnabled = false;

  try {
    const connection = await database.query<{
      database_name: string;
      database_user: string;
    }>(
      `
        SELECT
          current_database() AS database_name,
          current_user AS database_user
      `,
    );

    assert.deepEqual(connection.rows[0], {
      database_name: expectedDatabase,
      database_user: 'knowledge_app',
    });

    console.log('PASS: Local database and application role verified');

    assert.equal(new Set(temporaryIds).size, temporaryIds.length);

    const preexisting = await database.query<{
      count: number;
    }>(
      `
        SELECT COUNT(*)::integer AS count
        FROM knowledge.sources
        WHERE source_system = 'taans'
          AND entity_type = 'product'
          AND external_id = ANY($1::text[])
      `,
      [temporaryIds],
    );

    assert.equal(preexisting.rows[0]?.count, 0);

    cleanupEnabled = true;

    const product = createProduct(productId, T1);

    // Scenario 1: Concurrent first ingestion.
    const first = await verifyConcurrentIngestion(database, service, product, applicationName);

    const sourceId = first.sourceId;

    // Scenario 2: Repeated identical ingestion.
    const repeated = await service.ingest(product);

    assert.equal(repeated.outcome, 'unchanged');
    assert.equal(repeated.revision, 1);
    assert.equal(repeated.sourceId, sourceId);

    console.log('PASS: Repeated ingestion is idempotent');

    // Scenario 3: Commerce-only update.
    const commerceUpdated = createProduct(productId, T2);

    commerceUpdated.commerce.price = 1299;
    commerceUpdated.commerce.salePrice = 999;
    commerceUpdated.commerce.stock = 50;

    const commerceResult = await service.ingest(commerceUpdated);

    assert.equal(commerceResult.outcome, 'unchanged');

    assert.equal(commerceResult.revision, 1);

    const refreshedSource = await sources.findById(sourceId);

    assert.equal(refreshedSource?.sourceUpdatedAt?.toISOString(), T2);

    const originalRevision = await documents.findLatestBySourceId(sourceId);

    assert.equal(originalRevision?.sourceUpdatedAt?.toISOString(), T1);

    console.log('PASS: Commerce-only update refreshed source freshness');

    console.log('PASS: Commerce-only update preserved document revision');

    // Scenario 4: Equal timestamp with conflicting content.
    const conflict = await service.ingest(createProduct(productId, T2, 'Conflicting description'));

    assert.equal(conflict.outcome, 'conflict');

    console.log('PASS: Same-timestamp conflict rejected');

    // Scenario 5: Genuine knowledge content update.
    const changedProduct = createProduct(productId, T3, 'Updated cotton fabric description');

    const changed = await service.ingest(changedProduct);

    assert.equal(changed.outcome, 'created');
    assert.equal(changed.revision, 2);

    assert.equal(changed.sourceId, sourceId);

    console.log('PASS: Changed content created revision 2');

    // Scenario 6: Delayed stale product.
    const stale = await service.ingest(product);

    assert.equal(stale.outcome, 'stale');

    console.log('PASS: Older source version rejected');

    // Scenario 7: Two concurrent conflicting updates.
    const attempts = await Promise.allSettled([
      service.ingest(createProduct(productId, T4, 'Concurrent update A')),

      service.ingest(createProduct(productId, T4, 'Concurrent update B')),
    ]);

    const outcomes = attempts.map((attempt) => {
      if (attempt.status === 'rejected') {
        throw new Error('Concurrent update unexpectedly failed');
      }

      return attempt.value.outcome;
    });

    assert.deepEqual(outcomes.sort(), ['conflict', 'created']);

    const latest = await documents.findLatestBySourceId(sourceId);

    assert.equal(latest?.revision, 3);

    console.log('PASS: Concurrent conflicting updates serialized');

    // Scenario 8: Validate persisted database state.
    const counts = await database.query<{
      total: number;
      current: number;
    }>(
      `
        SELECT
          COUNT(*)::integer AS total,
          COUNT(*) FILTER (
            WHERE is_current = TRUE
          )::integer AS current
        FROM knowledge.documents
        WHERE source_id = $1
      `,
      [sourceId],
    );

    assert.deepEqual(counts.rows[0], {
      total: 3,
      current: 0,
    });

    console.log('PASS: Exactly three draft revisions persisted');

    console.log('PASS: No incomplete document activated');

    // Scenario 9: Force database failure for a new source.
    const failingService = createFailingService(database);

    await assert.rejects(failingService.ingest(createProduct(rollbackProductId, T1)), {
      code: '23514',
    });

    const rolledBackSource = await sources.findByIdentity({
      sourceSystem: 'taans',
      entityType: 'product',
      externalId: rollbackProductId,
    });

    assert.equal(rolledBackSource, null);

    console.log('PASS: Failed document insertion rolled back new source');

    // Scenario 10: Force failure for an existing source.
    await assert.rejects(
      failingService.ingest(createProduct(productId, T5, 'This revision must be rolled back')),
      {
        code: '23514',
      },
    );

    const sourceAfterRollback = await sources.findById(sourceId);

    assert.equal(sourceAfterRollback?.sourceUpdatedAt?.toISOString(), T4);

    const documentAfterRollback = await documents.findLatestBySourceId(sourceId);

    assert.equal(documentAfterRollback?.revision, 3);

    assert.equal(documentAfterRollback?.contentHash, latest?.contentHash);

    console.log('PASS: Failed update rolled back source freshness');

    console.log('PASS: Previous document revision preserved');

    console.log('All PostgreSQL ingestion verification scenarios passed');
  } finally {
    try {
      if (cleanupEnabled) {
        await database.query(
          `
            DELETE FROM knowledge.sources
            WHERE source_system = 'taans'
              AND entity_type = 'product'
              AND external_id = ANY($1::text[])
          `,
          [temporaryIds],
        );

        const remaining = await database.query<{
          count: number;
        }>(
          `
            SELECT COUNT(*)::integer AS count
            FROM knowledge.sources
            WHERE source_system = 'taans'
              AND entity_type = 'product'
              AND external_id = ANY($1::text[])
          `,
          [temporaryIds],
        );

        assert.equal(remaining.rows[0]?.count, 0);

        console.log('PASS: Temporary ingestion data removed');
      }
    } finally {
      await database.close();

      console.log('PASS: PostgreSQL pool closed');
    }
  }
}

main().catch((error: unknown) => {
  const code =
    typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
      ? error.code
      : 'INGESTION_VERIFICATION_FAILED';

  console.error('PostgreSQL ingestion verification failed', { code });

  process.exitCode = 1;
});
