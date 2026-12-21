import confluent from '@confluentinc/kafka-javascript';

import type { Logger } from 'pino';

import { EnvironmentError, type Environment } from '../../../config/env.js';

import type { PostgresEnvironment } from '../../../config/postgres-env.js';

import type { PostgresQueryExecutor } from '../../../integrations/postgres/postgres.transaction.js';

import { CatalogSyncJobRepository } from '../jobs/catalog-sync-job.repository.js';

import { assertManualCatalogSyncAccess } from './manual-catalog-sync.config.js';

import { CATALOG_INGESTION_TOPIC } from './catalog-sync.event.js';

import { CatalogSyncRequestService } from './catalog-sync-request.service.js';

export function createCatalogSyncRequestIntegration(
  env: Environment,
  postgres: PostgresEnvironment,
  database: PostgresQueryExecutor,
  logger: Logger,
  input: Record<string, string | undefined> = process.env,
): CatalogSyncRequestService | undefined {
  const enabled = input.KNOWLEDGE_CATALOG_SYNC_ENABLED ?? 'false';

  if (enabled === 'false') {
    return undefined;
  }

  if (enabled !== 'true' || env.NODE_ENV !== 'development') {
    throw new EnvironmentError(['KNOWLEDGE_CATALOG_SYNC_ENABLED']);
  }

  assertManualCatalogSyncAccess(env, postgres);

  const kafka = new confluent.KafkaJS.Kafka({
    kafkaJS: {
      clientId: 'knowledge-service-api',
      brokers: ['127.0.0.1:9092'],
    },
    'broker.address.family': 'v4',
  });

  return new CatalogSyncRequestService(
    new CatalogSyncJobRepository(database),

    async (event) => {
      const producer = kafka.producer({
        kafkaJS: {
          acks: -1,
          allowAutoTopicCreation: false,
        },
        'message.timeout.ms': 10000,
        'socket.connection.setup.timeout.ms': 5000,
      });

      let connected = false;

      try {
        await producer.connect();

        connected = true;

        await producer.send({
          topic: CATALOG_INGESTION_TOPIC,
          messages: [
            {
              key: event.aggregateKey,
              value: JSON.stringify(event),
            },
          ],
        });
      } catch (error: unknown) {
        logger.error(
          {
            jobId: event.payload.jobId,
            eventId: event.eventId,
          },
          'Catalogue synchronization publishing failed',
        );

        throw error;
      } finally {
        if (connected) {
          await producer.disconnect();
        }
      }
    },
  );
}
