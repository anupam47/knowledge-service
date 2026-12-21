import type { PostgresDatabase } from '../../../integrations/postgres/postgres.database.js';

import { AppError } from '../../../shared/errors/app-error.js';

import {
  createCatalogSyncRequestedEvent,
  type CatalogSyncRequestedEvent,
} from '../ingestion/catalog-sync.event.js';

import { CatalogRetryRepository } from './catalog-retry.repository.js';

import { getCatalogRetryDelayMs } from './catalog-retry.policy.js';

import { DeadLetterRepository, type KafkaDelivery } from './dead-letter.repository.js';

import { EventOutboxRepository } from './event-outbox.repository.js';

import { ProcessedEventRepository } from './processed-event.repository.js';

export type CatalogEventOutcome =
  | { status: 'completed' }
  | { status: 'duplicate' }
  | { status: 'dead_lettered' }
  | {
      status: 'retry_scheduled';
      retryJobId: string;
      delayMs: number;
    };

export class CatalogEventOutcomeService {
  constructor(private readonly database: Pick<PostgresDatabase, 'withTransaction'>) {}

  async finalize(
    event: CatalogSyncRequestedEvent,
    delivery: KafkaDelivery,
  ): Promise<CatalogEventOutcome> {
    return this.database.withTransaction(async (transaction) => {
      const retries = new CatalogRetryRepository(transaction);

      const processed = new ProcessedEventRepository(transaction);

      const job = await retries.lockTerminalJob(event.payload.jobId);

      const existingJobId = await processed.findJobId(delivery.consumerGroup, event.eventId);

      if (existingJobId !== null) {
        if (existingJobId !== job.id) {
          throw new AppError(
            'CATALOG_EVENT_INVALID',
            409,
            'Event identity conflicts with an existing job',
          );
        }

        return { status: 'duplicate' } as const;
      }

      let outcome: CatalogEventOutcome = {
        status: 'completed',
      };

      if (job.status !== 'completed') {
        if (job.failure_code === null) {
          throw new AppError(
            'CATALOG_SYNC_STATE_CONFLICT',
            409,
            'Failed catalogue job has no failure code',
          );
        }

        const delayMs = getCatalogRetryDelayMs(job.failure_code, job.attempt_number);

        if (delayMs !== null) {
          const retryJobId = await retries.createRetry(job.id);

          const retryEvent = createCatalogSyncRequestedEvent(retryJobId, event.correlationId);

          const outbox = new EventOutboxRepository(transaction);

          await outbox.enqueue(retryEvent, delayMs);

          outcome = {
            status: 'retry_scheduled',
            retryJobId,
            delayMs,
          };
        } else {
          const deadLetters = new DeadLetterRepository(transaction);

          await deadLetters.create({
            ...delivery,
            eventId: event.eventId,
            jobId: job.id,
            failureCode: job.failure_code,
          });

          outcome = {
            status: 'dead_lettered',
          };
        }
      }

      await processed.recordTerminal(delivery.consumerGroup, event.eventId, job.id);

      return outcome;
    });
  }
}
