import { EnvironmentError, parseEnv } from '../src/config/env.js';

import { parsePostgresEnv } from '../src/config/postgres-env.js';

import { createPostgresDatabase } from '../src/integrations/postgres/postgres.database.js';

import { assertManualCatalogSyncAccess } from '../src/modules/knowledge/ingestion/manual-catalog-sync.config.js';

import { ChunkCandidateRepository } from '../src/modules/knowledge/chunks/chunk-candidate.repository.js';

import { ChunkPersistenceService } from '../src/modules/knowledge/chunks/chunk-persistence.service.js';

import { parseChunkProcessingArguments } from '../src/modules/knowledge/chunks/manual-chunk-processing.config.js';

import { AppError } from '../src/shared/errors/app-error.js';

import { createLogger } from '../src/shared/logger/logger.js';

async function main(): Promise<void> {
  const selection = parseChunkProcessingArguments(process.argv.slice(2));

  const environment = parseEnv(process.env);

  const postgres = parsePostgresEnv(process.env, environment.NODE_ENV);

  assertManualCatalogSyncAccess(environment, postgres);

  const logger = createLogger(environment);

  const database = createPostgresDatabase(postgres, logger);

  try {
    const connection = await database.query<{
      database_name: string;

      database_user: string;
    }>(`
        SELECT
          current_database() AS database_name,
          current_user AS database_user
      `);

    const identity = connection.rows[0];

    if (
      identity?.database_name !== 'knowledge_service_dev' ||
      identity.database_user !== 'knowledge_app'
    ) {
      throw new AppError('CHUNK_PROCESSING_DISABLED', 503, 'Unexpected manual processing database');
    }

    const repository = new ChunkCandidateRepository(database);

    const persistence = new ChunkPersistenceService(database);

    const started = performance.now();

    const candidates = await repository.findCandidates(selection);

    logger.info(
      {
        entityType: selection.entityType,

        limit: selection.limit,

        includeExisting: selection.includeExisting,

        selected: candidates.length,
      },
      'Manual chunk processing started',
    );

    const summary = {
      selected: candidates.length,

      processed: 0,

      createdDocuments: 0,

      unchangedDocuments: 0,

      failedDocuments: 0,

      createdChunks: 0,

      reusedChunks: 0,
    };

    for (const candidate of candidates) {
      try {
        const result = await persistence.persist(candidate.documentId);

        summary.processed += 1;

        if (result.outcome === 'created') {
          summary.createdDocuments += 1;

          summary.createdChunks += result.chunkCount;
        } else {
          summary.unchangedDocuments += 1;

          summary.reusedChunks += result.chunkCount;
        }

        logger.info(
          {
            documentId: result.documentId,

            entityType: candidate.entityType,

            revision: result.revision,

            outcome: result.outcome,

            chunkCount: result.chunkCount,
          },
          'Document chunk processing completed',
        );
      } catch (error: unknown) {
        // Known document-level conflicts can
        // be skipped safely after rollback.
        if (error instanceof AppError && error.statusCode >= 400 && error.statusCode < 500) {
          summary.processed += 1;

          summary.failedDocuments += 1;

          logger.warn(
            {
              documentId: candidate.documentId,

              code: error.code,
            },
            'Document chunk processing rejected',
          );

          continue;
        }

        // Stop on unexpected infrastructure
        // or transaction failures.
        throw error;
      }
    }

    console.log(
      JSON.stringify(
        {
          entityType: selection.entityType,

          includeExisting: selection.includeExisting,

          ...summary,

          durationMs: Number((performance.now() - started).toFixed(2)),
        },
        null,
        2,
      ),
    );

    if (summary.failedDocuments > 0) {
      process.exitCode = 1;
    }
  } finally {
    await database.close();

    logger.info('Manual chunk processing database pool closed');
  }
}

main().catch((error: unknown) => {
  if (error instanceof EnvironmentError) {
    console.error('Invalid environment configuration', {
      fields: error.fields,
    });
  } else if (error instanceof AppError) {
    console.error('Manual chunk processing failed', {
      code: error.code,
    });
  } else {
    console.error('Manual chunk processing failed unexpectedly');
  }

  process.exitCode = 1;
});
