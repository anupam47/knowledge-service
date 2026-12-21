import { DeadLetterRepository } from '../events/dead-letter.repository.js';
import { CatalogRetryRepository } from '../events/catalog-retry.repository.js';
import { z } from 'zod';

import { AppError } from '../../../shared/errors/app-error.js';

import type { PostgresDatabase } from '../../../integrations/postgres/postgres.database.js';

import { CatalogSyncJobRepository } from '../jobs/catalog-sync-job.repository.js';

import type { CatalogSyncJob } from '../jobs/catalog-sync-job.types.js';

import { EventOutboxRepository } from '../events/event-outbox.repository.js';

import { createCatalogSyncRequestedEvent } from './catalog-sync.event.js';

const syncRequestSchema = z
  .object({
    productLimit: z.number().int().min(0).max(5).default(5),
    categoryLimit: z.number().int().min(0).max(3).default(3),
  })
  .strict()
  .refine((input) => input.productLimit + input.categoryLimit > 0);

export class CatalogSyncRequestService {
  constructor(private readonly database: Pick<PostgresDatabase, 'query' | 'withTransaction'>) {}

  async submit(input: unknown, correlationId: string): Promise<CatalogSyncJob> {
    const parsed = syncRequestSchema.safeParse(input);

    if (!parsed.success) {
      throw new AppError(
        'CATALOG_SYNC_INVALID_LIMIT',
        400,
        'Invalid catalogue synchronization limits',
      );
    }

    return this.database.withTransaction(async (transaction) => {
      const jobs = new CatalogSyncJobRepository(transaction);

      const outbox = new EventOutboxRepository(transaction);

      const job = await jobs.create(parsed.data, 'queued');

      const event = createCatalogSyncRequestedEvent(job.id, correlationId);

      await outbox.enqueue(event);

      return job;
    });
  }

  async attempts(id: string) {
    const job = await this.getById(id);
    return new CatalogRetryRepository(this.database).attempts(job.id);
  }

  async replay(id: string, actorId: string, correlationId: string): Promise<CatalogSyncJob> {
    if (!z.string().uuid().safeParse(id).success) {
      throw new AppError('CATALOG_SYNC_INVALID_JOB_ID', 400, 'Invalid job identifier');
    }

    return this.database.withTransaction(async (transaction) => {
      const letters = new DeadLetterRepository(transaction);
      const original = await letters.lockForReplay(id);
      const jobs = new CatalogSyncJobRepository(transaction);
      const job = await jobs.create(
        {
          productLimit: original.product_limit,
          categoryLimit: original.category_limit,
        },
        'queued',
      );

      await letters.linkReplay(original.id, job.id, actorId);
      await new EventOutboxRepository(transaction).enqueue(
        createCatalogSyncRequestedEvent(job.id, correlationId),
      );
      return job;
    });
  }

  async getById(id: string): Promise<CatalogSyncJob> {
    if (!z.string().uuid().safeParse(id).success) {
      throw new AppError(
        'CATALOG_SYNC_INVALID_JOB_ID',
        400,
        'Invalid catalogue synchronization job identifier',
      );
    }

    const job = await new CatalogSyncJobRepository(this.database).findById(id);

    if (job === null) {
      throw new AppError(
        'CATALOG_SYNC_JOB_NOT_FOUND',
        404,
        'Catalogue synchronization job not found',
      );
    }

    return job;
  }
}
