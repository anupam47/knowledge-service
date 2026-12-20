import { EnvironmentError, parseEnv } from '../src/config/env.js';

import { parsePostgresEnv } from '../src/config/postgres-env.js';

import { createPostgresDatabase } from '../src/integrations/postgres/postgres.database.js';

import { createBackgroundCatalogIntegration } from '../src/integrations/taans/catalog.integration.js';

import { createLogger } from '../src/shared/logger/logger.js';

import { AppError } from '../src/shared/errors/app-error.js';

import { CatalogSyncService } from '../src/modules/knowledge/ingestion/catalog-sync.service.js';

import { LocalSnapshotStorage } from '../src/integrations/storage/local-snapshot-storage.js';

import { CatalogSnapshotRepository } from '../src/modules/knowledge/snapshots/catalog-snapshot.repository.js';

import { CatalogSnapshotService } from '../src/modules/knowledge/snapshots/catalog-snapshot.service.js';

import {
  assertManualCatalogSyncAccess,
  parseCatalogSyncArguments,
} from '../src/modules/knowledge/ingestion/manual-catalog-sync.config.js';

async function main(): Promise<void> {
  const input = parseCatalogSyncArguments(process.argv.slice(2));

  const environment = parseEnv(process.env);

  const postgres = parsePostgresEnv(process.env, environment.NODE_ENV);

  assertManualCatalogSyncAccess(environment, postgres);

  const logger = createLogger(environment);

  const { client, pagination } = createBackgroundCatalogIntegration(environment);

  const database = createPostgresDatabase(postgres, logger);

  try {
    // Verify the actual PostgreSQL connection,
    // not just its configured connection URL.
    const result = await database.query<{
      database_name: string;
      database_user: string;
    }>(
      `
        SELECT
          current_database() AS database_name,
          current_user AS database_user
      `,
    );

    const connection = result.rows[0];

    if (
      connection?.database_name !== 'knowledge_service_dev' ||
      connection.database_user !== 'knowledge_app'
    ) {
      throw new AppError(
        'CATALOG_MANUAL_SYNC_DISABLED',
        503,
        'Unexpected manual synchronization database',
      );
    }

    const storage = new LocalSnapshotStorage('.knowledge-snapshots');

    const snapshotRepository = new CatalogSnapshotRepository(database);

    const snapshots = new CatalogSnapshotService(storage, snapshotRepository);

    const service = new CatalogSyncService(
      database,
      {
        scanProducts: () => pagination.scanProducts(),

        getCategories: () => client.getCategories(),
      },
      snapshots,
    );

    logger.info(
      {
        productLimit: input.productLimit,
        categoryLimit: input.categoryLimit,
      },
      'Manual catalogue synchronization started',
    );

    const started = performance.now();

    const job = await service.run(input);

    const snapshot = await snapshotRepository.findByJobId(job.id);

    console.log(
      JSON.stringify(
        {
          jobId: job.id,
          sourceSystem: job.sourceSystem,
          status: job.status,

          selectionReady: job.selectionReady,

          selectedProducts: job.selectedProductCount,
          selectedCategories: job.selectedCategoryCount,
          selectedRecords: job.selectedCount,

          processed: job.processedCount,

          created: job.createdCount,
          unchanged: job.unchangedCount,
          stale: job.staleCount,
          conflicts: job.conflictCount,
          failed: job.failedCount,

          failureCode: job.failureCode,

          snapshot:
            snapshot === null
              ? null
              : {
                  storageProvider: snapshot.storageProvider,
                  key: snapshot.reference.key,
                  sizeBytes: snapshot.reference.sizeBytes,
                  sha256: snapshot.reference.sha256,
                },

          startedAt: job.startedAt,
          finishedAt: job.finishedAt,

          durationMs: Number((performance.now() - started).toFixed(2)),
        },
        null,
        2,
      ),
    );

    if (job.status !== 'completed') {
      process.exitCode = 1;
    }
  } finally {
    await database.close();

    logger.info('Manual synchronization database pool closed');
  }
}

main().catch((error: unknown) => {
  if (error instanceof EnvironmentError) {
    console.error('Invalid environment configuration', {
      fields: error.fields,
    });
  } else if (error instanceof AppError) {
    console.error('Catalogue synchronization failed', {
      code: error.code,
    });
  } else {
    console.error('Catalogue synchronization failed unexpectedly');
  }

  process.exitCode = 1;
});
