import { DeadLetterRepository } from './modules/knowledge/events/dead-letter.repository.js';

import { processCatalogDelivery } from './modules/knowledge/events/catalog-delivery.service.js';

import { CatalogRetryRepository } from './modules/knowledge/events/catalog-retry.repository.js';

import { CatalogEventOutcomeService } from './modules/knowledge/events/catalog-event-outcome.service.js';

import { decodeCatalogSnapshot } from './modules/knowledge/snapshots/catalog-snapshot.decoder.js';

import confluent from '@confluentinc/kafka-javascript';

import { parseEnv } from './config/env.js';
import { parsePostgresEnv } from './config/postgres-env.js';
import { parseEmbeddingEnv } from './config/embedding-env.js';

import { PostgresDatabase } from './integrations/postgres/postgres.database.js';

import { createPostgresPool } from './integrations/postgres/postgres.pool.js';

import {
  withPostgresJobSession,
  type PostgresJobSession,
} from './integrations/postgres/postgres-job-session.js';
import { createBackgroundCatalogIntegration } from './integrations/taans/catalog.integration.js';
import { LocalSnapshotStorage } from './integrations/storage/local-snapshot-storage.js';
import { GeminiEmbeddingProvider } from './integrations/embeddings/gemini-embedding.provider.js';

import { CatalogSyncService } from './modules/knowledge/ingestion/catalog-sync.service.js';

import { CATALOG_INGESTION_TOPIC } from './modules/knowledge/ingestion/catalog-sync.event.js';

import {
  handleCatalogSyncMessage,
  parseCatalogSyncMessage,
} from './modules/knowledge/ingestion/catalog-sync-message.handler.js';

import { assertManualCatalogSyncAccess } from './modules/knowledge/ingestion/manual-catalog-sync.config.js';

import { CatalogSyncJobRepository } from './modules/knowledge/jobs/catalog-sync-job.repository.js';

import { ProcessedEventRepository } from './modules/knowledge/events/processed-event.repository.js';

import { CatalogSnapshotRepository } from './modules/knowledge/snapshots/catalog-snapshot.repository.js';
import { CatalogSnapshotService } from './modules/knowledge/snapshots/catalog-snapshot.service.js';

import { DocumentRepository } from './modules/knowledge/documents/document.repository.js';
import { ChunkPersistenceService } from './modules/knowledge/chunks/chunk-persistence.service.js';
import { DocumentEmbeddingService } from './modules/knowledge/embeddings/document-embedding.service.js';

import { AppError } from './shared/errors/app-error.js';
import { createLogger } from './shared/logger/logger.js';
import { safeErrorDetails } from './shared/logger/safe-error-details.js';
import { closeApplicationResources } from './shared/lifecycle/resource-shutdown.js';

const CONSUMER_GROUP = 'knowledge.ingestion.worker.v1';

async function main(): Promise<void> {
  const env = parseEnv(process.env);
  const postgres = parsePostgresEnv(process.env, env.NODE_ENV);

  assertManualCatalogSyncAccess(env, postgres);

  const embeddingEnv = parseEmbeddingEnv(process.env);

  const logger = createLogger(env);

  const { client, pagination } = createBackgroundCatalogIntegration(env);

  const kafka = new confluent.KafkaJS.Kafka({
    kafkaJS: {
      clientId: 'knowledge-service-worker',
      brokers: ['127.0.0.1:9092'],
    },
    'broker.address.family': 'v4',
  });

  const consumer = kafka.consumer({
    kafkaJS: {
      groupId: CONSUMER_GROUP,
      fromBeginning: true,
      autoCommit: false,
      allowAutoTopicCreation: false,
    },
  });

  const pool = createPostgresPool(postgres, logger);

  const database = new PostgresDatabase(pool);

  let connected = false;
  let stopping = false;

  let resolveStop: (() => void) | undefined;

  const stopped = new Promise<void>((resolve) => {
    resolveStop = resolve;
  });

  function requestStop(reason: string): void {
    if (stopping) {
      return;
    }

    stopping = true;

    logger.info({ reason }, 'Ingestion worker shutdown requested');

    resolveStop?.();
  }

  function onSigint(): void {
    requestStop('SIGINT');
  }

  function onSigterm(): void {
    requestStop('SIGTERM');
  }

  process.once('SIGINT', onSigint);
  process.once('SIGTERM', onSigterm);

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

    const identity = connection.rows[0];

    if (
      identity?.database_name !== 'knowledge_service_dev' ||
      identity.database_user !== 'knowledge_app'
    ) {
      throw new AppError(
        'CATALOG_WORKER_ACCESS_DISABLED',
        503,
        'Unexpected catalogue worker database',
      );
    }

    const deadLetters = new DeadLetterRepository(database);

    const provider = new GeminiEmbeddingProvider(embeddingEnv);

    const storage = new LocalSnapshotStorage('.knowledge-snapshots');

    function createSyncService(session: PostgresJobSession): CatalogSyncService {
      const retries = new CatalogRetryRepository(session);

      const documents = new DocumentRepository(session);

      const chunks = new ChunkPersistenceService(session);

      const embeddings = new DocumentEmbeddingService(session, provider);

      const snapshots = new CatalogSnapshotService(storage, new CatalogSnapshotRepository(session));

      return new CatalogSyncService(
        session,
        {
          scanProducts: () => pagination.scanProducts(),
          getCategories: () => client.getCategories(),
        },
        snapshots,

        async (documentId) => {
          const document = await documents.findById(documentId);

          if (document === null) {
            throw new AppError('CATALOG_SYNC_STATE_CONFLICT', 409, 'Knowledge document not found');
          }

          if (!document.isCurrent) {
            await chunks.persist(documentId);
          }

          await embeddings.indexDocument(documentId);
        },

        async (jobId) => {
          const snapshotJobId = await retries.findSnapshotJobId(jobId);

          if (snapshotJobId === null) {
            return null;
          }

          const snapshot = await snapshots.readVerified(snapshotJobId);

          if (snapshot === null) {
            throw new AppError(
              'CATALOG_SNAPSHOT_MISSING',
              500,
              'Required retry snapshot is unavailable',
            );
          }

          return decodeCatalogSnapshot(snapshot.bytes, snapshotJobId);
        },
      );
    }

    if (stopping) {
      return;
    }

    await consumer.connect();

    connected = true;

    if (stopping) {
      return;
    }

    await consumer.subscribe({
      topic: CATALOG_INGESTION_TOPIC,
    });

    if (stopping) {
      return;
    }

    await consumer.run({
      partitionsConsumedConcurrently: 1,

      eachMessage: async ({ topic, partition, message }) => {
        if (stopping) {
          return;
        }

        try {
          const delivery = {
            consumerGroup: CONSUMER_GROUP,
            topic,
            partition,
            offset: message.offset,
          };

          const handled = await processCatalogDelivery(
            delivery,

            () => {
              const event = parseCatalogSyncMessage(message.key, message.value);

              return withPostgresJobSession(
                pool,
                event.payload.jobId,

                (session) => {
                  const jobs = new CatalogSyncJobRepository(session);

                  const processed = new ProcessedEventRepository(session);

                  const outcomes = new CatalogEventOutcomeService(session);

                  const service = createSyncService(session);

                  return handleCatalogSyncMessage(
                    event,
                    jobs,
                    service,
                    processed,
                    CONSUMER_GROUP,

                    async (currentEvent) => {
                      const outcome = await outcomes.finalize(currentEvent, delivery);

                      logger.info(
                        {
                          eventId: currentEvent.eventId,
                          jobId: currentEvent.payload.jobId,
                          ...outcome,
                        },
                        'Catalogue event outcome persisted',
                      );
                    },
                  );
                },
              );
            },

            deadLetters,

            () =>
              consumer.commitOffsets([
                {
                  topic,
                  partition,
                  offset: (BigInt(message.offset) + 1n).toString(),
                },
              ]),
          );

          if (handled.status === 'malformed') {
            logger.warn(delivery, 'Malformed catalogue event dead-lettered and offset committed');

            return;
          }

          const job = handled.result;

          logger.info(
            {
              jobId: job.id,
              status: job.status,
              partition,
              offset: message.offset,
            },
            'Catalogue job processed and offset committed',
          );
        } catch (error: unknown) {
          logger.error(
            {
              error: safeErrorDetails(error),
            },
            'Catalogue event processing failed',
          );

          process.exitCode = 1;

          requestStop('event_processing_failure');
        }
      },
    });

    logger.info(
      {
        topic: CATALOG_INGESTION_TOPIC,
        consumerGroup: CONSUMER_GROUP,
      },
      'Knowledge ingestion worker started',
    );

    await stopped;
  } finally {
    try {
      if (connected) {
        await consumer.disconnect();

        logger.info('Kafka consumer disconnected');
      }
    } finally {
      const successful = await closeApplicationResources(null, database, logger);

      if (!successful) {
        process.exitCode = 1;
      }

      process.removeListener('SIGINT', onSigint);
      process.removeListener('SIGTERM', onSigterm);
    }
  }
}

void main().catch((error: unknown) => {
  console.error('Ingestion worker failed', safeErrorDetails(error));

  process.exitCode = 1;
});
