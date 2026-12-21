import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

import { parseEnv } from '../src/config/env.js';

import { parsePostgresEnv } from '../src/config/postgres-env.js';

import { createPostgresDatabase } from '../src/integrations/postgres/postgres.database.js';

import type { PostgresQueryExecutor } from '../src/integrations/postgres/postgres.transaction.js';

import type {
  EmbeddingInput,
  EmbeddingProvider,
  EmbeddingResult,
} from '../src/integrations/embeddings/embedding.provider.js';

import type { CatalogProductDto } from '../src/integrations/taans/catalog.types.js';

import { createLogger } from '../src/shared/logger/logger.js';

import { CatalogIngestionService } from '../src/modules/knowledge/ingestion/catalog-ingestion.service.js';

import { SourceRepository } from '../src/modules/knowledge/sources/source.repository.js';

import { DocumentRepository } from '../src/modules/knowledge/documents/document.repository.js';

import { ChunkPersistenceService } from '../src/modules/knowledge/chunks/chunk-persistence.service.js';

import { DocumentEmbeddingService } from '../src/modules/knowledge/embeddings/document-embedding.service.js';

import { EmbeddingProfileRepository } from '../src/modules/knowledge/embeddings/embedding-profile.repository.js';

import { EmbeddingRepository } from '../src/modules/knowledge/embeddings/embedding.repository.js';

import type { CreateEmbeddingProfileInput } from '../src/modules/knowledge/embeddings/embedding.types.js';

import { assertCatalogVerificationAccess } from './catalog-verification.config.js';

const externalId = randomBytes(12).toString('hex');

const profileInput: CreateEmbeddingProfileInput = {
  provider: 'verification',
  model: `embedding-test-${externalId}`,
  dimensions: 3,
  configurationVersion: 1,
  configuration: {},
};

function createProduct(revision: number): CatalogProductDto {
  return {
    sourceSystem: 'taans',
    entityType: 'product',
    externalId,
    sourceUpdatedAt: `2026-01-0${revision}T10:00:00.000Z`,
    status: 'active',

    knowledge: {
      name: 'Temporary embedding verification product',
      slug: `embedding-verification-${externalId}`,

      description: (
        `Revision ${revision}. Comfortable woven cotton fabric ` +
        'designed for breathable summer clothing. '
      ).repeat(35),

      shortDescription: 'Temporary verification fixture',
      brand: 'Verification Brand',
      category: null,
      subCategoryIds: [],
      tags: ['verification'],

      attributes: {
        colors: ['Blue'],
        sizes: ['M'],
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

function vectors(inputs: readonly EmbeddingInput[]): EmbeddingResult[] {
  return inputs.map(() => ({
    vector: [1, 0, 0],
    inputTokenCount: 5,
  }));
}

async function main(): Promise<void> {
  const environment = parseEnv(process.env);

  const postgres = parsePostgresEnv(process.env, environment.NODE_ENV);

  const expectedDatabase = assertCatalogVerificationAccess(environment, postgres);

  const database = createPostgresDatabase(postgres, createLogger(environment));

  const sources = new SourceRepository(database);

  const documents = new DocumentRepository(database);

  const profiles = new EmbeddingProfileRepository(database);

  const embeddings = new EmbeddingRepository(database);

  const ingestion = new CatalogIngestionService(database);

  const chunkPersistence = new ChunkPersistenceService(database);

  const identity = {
    sourceSystem: 'taans',
    entityType: 'product',
    externalId,
  } as const;

  let generatedCount = 0;

  const provider: EmbeddingProvider = {
    profile: profileInput,

    embedBatch(inputs) {
      generatedCount += inputs.length;

      return Promise.resolve(vectors(inputs));
    },
  };

  const service = new DocumentEmbeddingService(database, provider, 1);

  async function prepareRevision(revision: number) {
    const result = await ingestion.ingest(createProduct(revision));

    assert.equal(result.outcome, 'created');

    const source = await sources.findByIdentity(identity);

    assert.ok(source);

    const document = await documents.findLatestBySourceId(source.id);

    assert.ok(document);
    assert.equal(document.revision, revision);
    assert.equal(document.isCurrent, false);

    const chunkResult = await chunkPersistence.persist(document.id);

    assert.ok(chunkResult.chunkCount > 1);
    assert.ok(chunkResult.chunkCount <= 16);

    return {
      source,
      document,
      chunkCount: chunkResult.chunkCount,
    };
  }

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

    assert.equal(connection.rows[0]?.database_name, expectedDatabase);

    assert.equal(connection.rows[0]?.database_user, 'knowledge_app');

    console.log('PASS: Approved database and application role verified');

    // Scenario 1: Initial indexing and repeat indexing.
    const first = await prepareRevision(1);

    const indexed = await service.indexDocument(first.document.id);

    assert.equal(indexed.outcome, 'indexed');

    assert.equal(indexed.insertedCount, first.chunkCount);

    assert.equal(indexed.newlyActivated, true);

    const profile = await profiles.findByIdentity(profileInput);

    assert.ok(profile);

    const firstStored = await embeddings.findByDocumentAndProfile(first.document.id, profile.id);

    assert.equal(firstStored.length, first.chunkCount);

    const firstCurrent = await documents.findCurrentBySourceId(first.source.id);

    assert.equal(firstCurrent?.id, first.document.id);

    console.log('PASS: Initial vectors persisted and document activated');

    const beforeRepeat = generatedCount;

    const repeated = await service.indexDocument(first.document.id);

    assert.equal(repeated.outcome, 'unchanged');
    assert.equal(repeated.insertedCount, 0);
    assert.equal(generatedCount, beforeRepeat);

    console.log('PASS: Repeated indexing did not regenerate vectors');

    // Scenario 2: Failed batch and durable progress.
    const second = await prepareRevision(2);

    const providerFailure = new Error('Synthetic provider failure');

    let batchCalls = 0;

    const failingProvider: EmbeddingProvider = {
      profile: profileInput,

      embedBatch(inputs) {
        batchCalls += 1;

        if (batchCalls === 2) {
          return Promise.reject(providerFailure);
        }

        return Promise.resolve(vectors(inputs));
      },
    };

    const failingService = new DocumentEmbeddingService(database, failingProvider, 1);

    await assert.rejects(
      failingService.indexDocument(second.document.id),
      (error) => error === providerFailure,
    );

    const partial = await embeddings.findByDocumentAndProfile(second.document.id, profile.id);

    assert.equal(partial.length, 1);

    assert.equal((await documents.findCurrentBySourceId(first.source.id))?.id, first.document.id);

    console.log('PASS: Failed batch retained completed draft embeddings');

    console.log('PASS: Previous current revision remained available');

    // Scenario 3: Force rollback after real activation SQL.
    const publicationFailure = new Error('Forced publication rollback');

    const rollbackDatabase = {
      withTransaction<T>(work: (transaction: PostgresQueryExecutor) => Promise<T>): Promise<T> {
        return database.withTransaction(async (transaction) => {
          const result = await work(transaction);

          if (result === true) {
            throw publicationFailure;
          }

          return result;
        });
      },
    };

    const rollbackService = new DocumentEmbeddingService(rollbackDatabase, provider, 1);

    await assert.rejects(
      rollbackService.indexDocument(second.document.id),
      (error) => error === publicationFailure,
    );

    const completedDraft = await embeddings.findByDocumentAndProfile(
      second.document.id,
      profile.id,
    );

    assert.equal(completedDraft.length, second.chunkCount);

    assert.equal((await documents.findCurrentBySourceId(first.source.id))?.id, first.document.id);

    assert.equal((await documents.findById(second.document.id))?.isCurrent, false);

    console.log('PASS: Publication failure rolled back revision activation');

    const beforeResume = generatedCount;

    const resumed = await service.indexDocument(second.document.id);

    assert.equal(resumed.insertedCount, 0);
    assert.equal(resumed.newlyActivated, true);
    assert.equal(generatedCount, beforeResume);

    assert.equal((await documents.findById(first.document.id))?.isCurrent, false);

    console.log('PASS: Completed draft activated without regenerating vectors');

    // Scenario 4: A newer revision arrives during inference.
    const third = await prepareRevision(3);

    const staleProvider: EmbeddingProvider = {
      profile: profileInput,

      async embedBatch(inputs) {
        const changed = await ingestion.ingest(createProduct(4));

        assert.equal(changed.outcome, 'created');

        return vectors(inputs);
      },
    };

    const staleService = new DocumentEmbeddingService(database, staleProvider, 16);

    await assert.rejects(staleService.indexDocument(third.document.id), {
      code: 'EMBEDDING_DOCUMENT_STATE_CONFLICT',
    });

    const staleRows = await embeddings.findByDocumentAndProfile(third.document.id, profile.id);

    assert.equal(staleRows.length, 0);

    assert.equal((await documents.findCurrentBySourceId(first.source.id))?.id, second.document.id);

    console.log('PASS: Superseded inference result rejected');

    // Scenario 5: Concurrent indexing of the same revision.
    const latest = await documents.findLatestBySourceId(first.source.id);

    assert.ok(latest);
    assert.equal(latest.revision, 4);

    const latestChunks = await chunkPersistence.persist(latest.id);

    let arrivals = 0;

    let release: () => void = () => {
      throw new Error('Release not initialized');
    };

    let bothArrived: () => void = () => {
      throw new Error('Arrival not initialized');
    };

    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const entered = new Promise<void>((resolve) => {
      bothArrived = resolve;
    });

    const concurrentProvider: EmbeddingProvider = {
      profile: profileInput,

      async embedBatch(inputs) {
        arrivals += 1;

        if (arrivals === 2) {
          bothArrived();
        }

        await gate;

        return vectors(inputs);
      },
    };

    const concurrentService = new DocumentEmbeddingService(database, concurrentProvider, 16);

    const running = Promise.allSettled([
      concurrentService.indexDocument(latest.id),
      concurrentService.indexDocument(latest.id),
    ]);

    const simultaneous = await Promise.race([
      entered.then(() => true),
      delay(10000, false, { ref: false }),
    ]);

    release();

    const outcomes = await running;

    assert.equal(simultaneous, true, 'Provider calls should not hold source locks');

    const left = outcomes[0];
    const right = outcomes[1];

    assert.ok(left?.status === 'fulfilled');
    assert.ok(right?.status === 'fulfilled');

    assert.equal(left.value.insertedCount + right.value.insertedCount, latestChunks.chunkCount);

    assert.equal(Number(left.value.newlyActivated) + Number(right.value.newlyActivated), 1);

    const finalRows = await embeddings.findByDocumentAndProfile(latest.id, profile.id);

    assert.equal(finalRows.length, latestChunks.chunkCount);

    console.log('PASS: Provider calls executed outside database locks');

    console.log('PASS: Concurrent indexing prevented duplicate vectors');

    console.log('PASS: Exactly one document activation occurred');

    console.log('All 5 PostgreSQL embedding persistence scenarios passed');
  } finally {
    try {
      await database.withTransaction(async (transaction) => {
        await transaction.query(
          `
              DELETE FROM knowledge.sources
              WHERE source_system = $1
                AND entity_type = $2
                AND external_id = $3
            `,
          ['taans', 'product', externalId],
        );

        await transaction.query(
          `
              DELETE FROM knowledge.embedding_profiles
              WHERE provider = $1
                AND model = $2
            `,
          [profileInput.provider, profileInput.model],
        );
      });

      console.log('PASS: Temporary embedding fixtures removed');
    } finally {
      await database.close();

      console.log('PASS: PostgreSQL pool closed');
    }
  }
}

await main();
