import assert from 'node:assert/strict';

import { randomBytes } from 'node:crypto';

import { setTimeout as delay } from 'node:timers/promises';

import { parseEnv } from '../src/config/env.js';

import { parsePostgresEnv } from '../src/config/postgres-env.js';

import {
  createPostgresDatabase,
  type PostgresDatabase,
} from '../src/integrations/postgres/postgres.database.js';

import type { CatalogProductDto } from '../src/integrations/taans/catalog.types.js';

import { CatalogIngestionService } from '../src/modules/knowledge/ingestion/catalog-ingestion.service.js';

import { SourceRepository } from '../src/modules/knowledge/sources/source.repository.js';

import { DocumentRepository } from '../src/modules/knowledge/documents/document.repository.js';

import { ChunkRepository } from '../src/modules/knowledge/chunks/chunk.repository.js';

import {
  ChunkPersistenceService,
  type ChunkPersistenceResult,
} from '../src/modules/knowledge/chunks/chunk-persistence.service.js';

import {
  buildDocumentChunks,
  type BuildDocumentChunksOptions,
} from '../src/modules/knowledge/chunks/document-chunk.builder.js';

import { assertCatalogVerificationAccess } from './catalog-verification.config.js';

import { AppError } from '../src/shared/errors/app-error.js';

import { createLogger } from '../src/shared/logger/logger.js';

const OPTIONS: BuildDocumentChunksOptions = {
  chunking: {
    strategy: 'structured',

    maxChunkBytes: 128,

    overlapBytes: 16,
  },
};

const T1 = '2026-01-01T10:00:00.000Z';

const T2 = '2026-01-02T10:00:00.000Z';

const T3 = '2026-01-03T10:00:00.000Z';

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

function createProduct(externalId: string): CatalogProductDto {
  return {
    sourceSystem: 'taans',

    entityType: 'product',

    externalId,

    sourceUpdatedAt: T1,

    status: 'active',

    knowledge: {
      name: 'Chunk verification cotton shirt',

      slug: `chunk-verification-${externalId}`,

      description: (
        'Comfortable cotton fabric for everyday wear. ' +
        'Breathable material suitable for summer. ' +
        'Designed for casual clothing and easy maintenance. '
      )
        .repeat(12)
        .trim(),

      shortDescription: 'Synthetic catalogue verification product',

      brand: 'Verification brand',

      category: null,

      subCategoryIds: [],

      tags: ['cotton', 'casual'],

      attributes: {
        colors: ['Blue'],

        sizes: ['M', 'L'],

        materials: ['Cotton'],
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

async function verifyConcurrentPersistence(
  database: PostgresDatabase,
  documentId: string,
): Promise<void> {
  const locked = deferred<number>();

  const release = deferred<void>();

  const persistence = new ChunkPersistenceService(database);

  // Keep the first transaction open after it
  // creates the complete chunk set.
  const holder = database.withTransaction(async (transaction) => {
    const transactionalPersistence = new ChunkPersistenceService({
      withTransaction: (work) => work(transaction),
    });

    const result = await transactionalPersistence.persist(documentId, OPTIONS);

    assert.equal(result.outcome, 'created');

    assert.ok(result.chunkCount > 1);

    const connection = await transaction.query<{
      pid: number;
    }>('SELECT pg_backend_pid() AS pid');

    const pid = connection.rows[0]?.pid;

    assert.ok(pid !== undefined);

    locked.resolve(pid);

    await release.promise;

    return result;
  });

  void holder.catch(() => undefined);

  let contender: Promise<ChunkPersistenceResult> | undefined;

  try {
    const holderPid = await Promise.race([
      locked.promise,

      holder.then(() => {
        throw new Error('Lock holder completed unexpectedly');
      }),
    ]);

    // Start an independent PostgreSQL transaction.
    contender = persistence.persist(documentId, OPTIONS);

    void contender.catch(() => undefined);

    let blocked = false;

    // Observe the actual PostgreSQL blocking
    // relationship using a third connection.
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const probe = await database.query<{
        blocked: boolean;
      }>(
        `
          SELECT EXISTS (
            SELECT 1
            FROM pg_stat_activity AS activity
            WHERE activity.datname = current_database()
              AND activity.usename = current_user
              AND activity.pid <> $1::integer
              AND $1::integer = ANY(
                pg_blocking_pids(activity.pid)
              )
          ) AS blocked
        `,
        [holderPid],
      );

      if (probe.rows[0]?.blocked === true) {
        blocked = true;

        break;
      }

      await delay(50);
    }

    assert.equal(blocked, true);

    console.log('PASS: Actual PostgreSQL chunk lock wait observed');

    release.resolve(undefined);

    const [first, second] = await Promise.all([holder, contender]);

    assert.equal(first.outcome, 'created');

    assert.equal(second.outcome, 'unchanged');

    assert.equal(first.chunkCount, second.chunkCount);

    assert.deepEqual(
      first.chunks.map((chunk) => chunk.id),

      second.chunks.map((chunk) => chunk.id),
    );

    console.log('PASS: Concurrent processing reused the same chunk set');
  } finally {
    release.resolve(undefined);

    await Promise.allSettled(contender === undefined ? [holder] : [holder, contender]);
  }
}

async function main(): Promise<void> {
  const environment = parseEnv(process.env);

  const postgres = parsePostgresEnv(process.env, environment.NODE_ENV);

  const expectedDatabase = assertCatalogVerificationAccess(environment, postgres);

  // Lock verification requires at least
  // three simultaneous database connections.
  const database = createPostgresDatabase(
    {
      ...postgres,

      DATABASE_POOL_MAX: Math.max(3, postgres.DATABASE_POOL_MAX),
    },
    createLogger(environment),
  );

  const ingestion = new CatalogIngestionService(database);

  const persistence = new ChunkPersistenceService(database);

  const sources = new SourceRepository(database);

  const documents = new DocumentRepository(database);

  const chunks = new ChunkRepository(database);

  const fixtureIds: string[] = [];

  async function createFixture() {
    const product = createProduct(randomBytes(12).toString('hex'));

    assert.equal(await sources.findByIdentity(product), null);

    fixtureIds.push(product.externalId);

    const result = await ingestion.ingest(product);

    assert.equal(result.outcome, 'created');

    assert.ok(result.documentId);

    return {
      product,

      documentId: result.documentId,

      sourceId: result.sourceId,
    };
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

    console.log('PASS: Approved database and application role verified');

    // Scenario 1:
    // Persist chunks for an actual staged document.

    const first = await createFixture();

    const initial = await persistence.persist(first.documentId, OPTIONS);

    assert.equal(initial.outcome, 'created');

    assert.ok(initial.chunkCount > 1);

    const persisted = await chunks.findByDocumentId(first.documentId);

    assert.deepEqual(persisted, initial.chunks);

    const source = await sources.findById(first.sourceId);

    const document = await documents.findById(first.documentId);

    assert.ok(source);

    assert.ok(document);

    assert.equal(document.isCurrent, false);

    const expected = buildDocumentChunks(document, source, OPTIONS);

    assert.equal(persisted.length, expected.length);

    for (const [index, chunk] of persisted.entries()) {
      assert.equal(chunk.chunkIndex, index);

      assert.equal(chunk.documentId, first.documentId);

      assert.equal(chunk.contentHash, expected[index]?.contentHash);

      assert.deepEqual(chunk.metadata, expected[index]?.metadata);

      assert.equal(chunk.tokenCount, null);
    }

    console.log('PASS: Actual chunks persisted in ordinal order');

    console.log('PASS: Content hashes and provenance preserved');

    console.log('PASS: Document remains a draft');

    // Scenario 2:
    // Identical deterministic reprocessing.

    const repeated = await persistence.persist(first.documentId, OPTIONS);

    assert.equal(repeated.outcome, 'unchanged');

    assert.deepEqual(
      repeated.chunks.map((chunk) => chunk.id),

      initial.chunks.map((chunk) => chunk.id),
    );

    console.log('PASS: Repeated processing reused existing chunk IDs');

    // Scenario 3:
    // Conflicting chunking policy cannot overwrite
    // the already persisted chunk set.

    await assert.rejects(
      persistence.persist(first.documentId, {
        chunking: {
          strategy: 'fixed',

          maxChunkBytes: 64,
        },
      }),
      {
        code: 'CHUNK_SET_CONFLICT',
      },
    );

    assert.deepEqual(await chunks.findByDocumentId(first.documentId), persisted);

    console.log('PASS: Conflicting chunking policy rejected');

    console.log('PASS: Existing chunks remained unchanged');

    // Scenario 4:
    // Actual concurrent persistence and lock wait.

    const concurrent = await createFixture();

    await verifyConcurrentPersistence(database, concurrent.documentId);

    // Scenario 5:
    // A new document revision receives a new
    // chunk set without overwriting history.

    const changed: CatalogProductDto = {
      ...first.product,

      sourceUpdatedAt: T2,

      knowledge: {
        ...first.product.knowledge,

        description: 'Updated product description. ' + first.product.knowledge.description,
      },
    };

    const revision = await ingestion.ingest(changed);

    assert.equal(revision.outcome, 'created');

    assert.equal(revision.revision, 2);

    assert.ok(revision.documentId);

    assert.notEqual(revision.documentId, first.documentId);

    await assert.rejects(persistence.persist(first.documentId, OPTIONS), {
      code: 'CHUNK_DOCUMENT_STATE_CONFLICT',
    });

    const revised = await persistence.persist(revision.documentId, OPTIONS);

    assert.equal(revised.outcome, 'created');

    assert.equal(revised.revision, 2);

    assert.deepEqual(await chunks.findByDocumentId(first.documentId), persisted);

    console.log('PASS: Historical revision protected');

    console.log('PASS: New revision received independent chunks');

    // Scenario 6:
    // Roll back an entire batch of inserted chunks.

    const rollback = await createFixture();

    const rollbackError = new Error('Intentional chunk rollback');

    await assert.rejects(
      database.withTransaction(async (transaction) => {
        const transactionalPersistence = new ChunkPersistenceService({
          withTransaction: (work) => work(transaction),
        });

        const result = await transactionalPersistence.persist(rollback.documentId, OPTIONS);

        assert.equal(result.outcome, 'created');

        const transactionalChunks = new ChunkRepository(transaction);

        const visible = await transactionalChunks.findByDocumentId(rollback.documentId);

        assert.ok(visible.length > 1);

        assert.equal(visible.length, result.chunkCount);

        throw rollbackError;
      }),

      (error: unknown) => error === rollbackError,
    );

    assert.deepEqual(await chunks.findByDocumentId(rollback.documentId), []);

    console.log('PASS: Failed transaction removed all inserted chunks');

    const recovered = await persistence.persist(rollback.documentId, OPTIONS);

    assert.equal(recovered.outcome, 'created');

    console.log('PASS: Chunk persistence recovered after rollback');

    // Scenario 7:
    // Inactive sources cannot be processed.

    const inactiveSource = await sources.findById(rollback.sourceId);

    assert.ok(inactiveSource);

    const updated = await sources.upsert({
      ...inactiveSource,

      status: 'inactive',

      sourceUpdatedAt: new Date(T3),
    });

    assert.ok(updated);

    assert.equal(updated.status, 'inactive');

    await assert.rejects(persistence.persist(rollback.documentId, OPTIONS), {
      code: 'CHUNK_SOURCE_UNAVAILABLE',
    });

    console.log('PASS: Inactive source processing rejected');

    console.log('All 7 PostgreSQL chunk persistence scenarios passed');
  } finally {
    try {
      if (fixtureIds.length > 0) {
        await database.query(
          `
            DELETE FROM knowledge.sources
            WHERE source_system = 'taans'
              AND entity_type = 'product'
              AND external_id = ANY($1::text[])
          `,
          [fixtureIds],
        );

        console.log('PASS: Temporary sources, documents and chunks removed');
      }
    } finally {
      await database.close();

      console.log('PASS: PostgreSQL pool closed');
    }
  }
}

main().catch((error: unknown) => {
  if (error instanceof AppError) {
    console.error('Chunk persistence verification failed', { code: error.code });
  } else if (error instanceof assert.AssertionError) {
    console.error(error.message);
  } else {
    console.error('Unexpected chunk persistence verification failure');
  }

  process.exitCode = 1;
});
