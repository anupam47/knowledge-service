import { AppError } from '../../../shared/errors/app-error.js';

import type { CatalogSyncJobRepository } from '../jobs/catalog-sync-job.repository.js';
import type { CatalogSyncJob } from '../jobs/catalog-sync-job.types.js';

import type { CatalogSyncService } from './catalog-sync.service.js';

import { parseCatalogSyncRequestedEvent } from './catalog-sync.event.js';

function invalidMessage(): AppError {
  return new AppError('CATALOG_EVENT_INVALID', 400, 'Invalid catalogue synchronization message');
}

export async function handleCatalogSyncMessage(
  key: Buffer | null,
  value: Buffer | null,
  jobs: Pick<CatalogSyncJobRepository, 'claimQueued' | 'findById'>,
  service: Pick<CatalogSyncService, 'runClaimedJob'>,
): Promise<CatalogSyncJob> {
  if (key === null || value === null || value.byteLength > 4096) {
    throw invalidMessage();
  }

  let input: unknown;

  try {
    input = JSON.parse(value.toString('utf8'));
  } catch {
    throw invalidMessage();
  }

  const event = parseCatalogSyncRequestedEvent(input);

  if (key.toString('utf8') !== event.aggregateKey) {
    throw invalidMessage();
  }

  const claimed = await jobs.claimQueued(event.payload.jobId);

  const job =
    claimed === null
      ? await jobs.findById(event.payload.jobId)
      : await service.runClaimedJob(claimed);

  if (job === null) {
    throw new AppError(
      'CATALOG_SYNC_JOB_NOT_FOUND',
      404,
      'Catalogue synchronization job not found',
    );
  }

  if (job.id !== event.payload.jobId || job.status === 'queued' || job.status === 'running') {
    throw new AppError(
      'CATALOG_SYNC_STATE_CONFLICT',
      409,
      'Catalogue synchronization job is not terminal',
    );
  }

  return job;
}
