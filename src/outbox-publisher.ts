import { setTimeout as delay } from 'node:timers/promises';

import { parseEnv } from './config/env.js';
import { parsePostgresEnv } from './config/postgres-env.js';

import { createPostgresDatabase } from './integrations/postgres/postgres.database.js';

import { createCatalogEventPublisher } from './integrations/kafka/catalog-event.publisher.js';

import { EventOutboxRepository } from './modules/knowledge/events/event-outbox.repository.js';

import { OutboxPublisherService } from './modules/knowledge/events/outbox-publisher.service.js';

import { assertManualCatalogSyncAccess } from './modules/knowledge/ingestion/manual-catalog-sync.config.js';

import { AppError } from './shared/errors/app-error.js';
import { createLogger } from './shared/logger/logger.js';
import { safeErrorDetails } from './shared/logger/safe-error-details.js';

import { closeApplicationResources } from './shared/lifecycle/resource-shutdown.js';

async function main(): Promise<void> {
  const env = parseEnv(process.env);

  const postgres = parsePostgresEnv(process.env, env.NODE_ENV);

  assertManualCatalogSyncAccess(env, postgres);

  const logger = createLogger(env);

  const database = createPostgresDatabase(postgres, logger);

  const transport = createCatalogEventPublisher();

  const publisher = new OutboxPublisherService(
    new EventOutboxRepository(database),
    transport.publish,
  );

  const controller = new AbortController();

  function requestStop(): void {
    if (!controller.signal.aborted) {
      logger.info('Outbox publisher shutdown requested');

      controller.abort();
    }
  }

  process.once('SIGINT', requestStop);
  process.once('SIGTERM', requestStop);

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
        'CATALOG_PUBLISHER_ACCESS_DISABLED',
        503,
        'Unexpected outbox publisher database',
      );
    }

    logger.info('Knowledge outbox publisher started');

    while (!controller.signal.aborted) {
      const result = await publisher.publishNext();

      if (result.status === 'idle') {
        try {
          await delay(1000, undefined, {
            signal: controller.signal,
          });
        } catch (error: unknown) {
          if (!controller.signal.aborted) {
            throw error;
          }
        }

        continue;
      }

      if (result.status === 'published') {
        logger.info(result, 'Outbox event published');
      } else {
        logger.warn(result, 'Outbox publication deferred');
      }
    }
  } finally {
    try {
      await transport.close();

      logger.info('Kafka publisher connection closed');
    } finally {
      const successful = await closeApplicationResources(null, database, logger);

      if (!successful) {
        process.exitCode = 1;
      }

      process.removeListener('SIGINT', requestStop);
      process.removeListener('SIGTERM', requestStop);
    }
  }
}

void main().catch((error: unknown) => {
  console.error('Outbox publisher failed', safeErrorDetails(error));

  process.exitCode = 1;
});
