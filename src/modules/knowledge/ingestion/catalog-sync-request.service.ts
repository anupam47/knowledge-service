import { z } from 'zod';

import { AppError } from '../../../shared/errors/app-error.js';

import type { CatalogSyncJobRepository } from '../jobs/catalog-sync-job.repository.js';
import type { CatalogSyncJob } from '../jobs/catalog-sync-job.types.js';

import {
  createCatalogSyncRequestedEvent,
  type CatalogSyncRequestedEvent,
} from './catalog-sync.event.js';

const syncRequestSchema = z
  .object({
    productLimit: z.number().int().min(0).max(5).default(5),

    categoryLimit: z.number().int().min(0).max(3).default(3),
  })
  .strict()
  .refine((input) => input.productLimit + input.categoryLimit > 0);

export class CatalogSyncRequestService {
  constructor(
    private readonly jobs: Pick<CatalogSyncJobRepository, 'create' | 'findById'>,

    private readonly publish: (event: CatalogSyncRequestedEvent) => Promise<void>,
  ) {}

  async submit(input: unknown, correlationId: string): Promise<CatalogSyncJob> {
    const parsed = syncRequestSchema.safeParse(input);

    if (!parsed.success) {
      throw new AppError(
        'CATALOG_SYNC_INVALID_LIMIT',
        400,
        'Invalid catalogue synchronization limits',
      );
    }

    const job = await this.jobs.create(parsed.data, 'queued');

    const event = createCatalogSyncRequestedEvent(job.id, correlationId);

    try {
      await this.publish(event);
    } catch {
      throw new AppError(
        'CATALOG_SYNC_PUBLISH_FAILED',
        503,
        'Catalogue synchronization event could not be published',
      );
    }

    return job;
  }

  async getById(id: string): Promise<CatalogSyncJob> {
    if (!z.string().uuid().safeParse(id).success) {
      throw new AppError(
        'CATALOG_SYNC_INVALID_JOB_ID',
        400,
        'Invalid catalogue synchronization job identifier',
      );
    }

    const job = await this.jobs.findById(id);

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
