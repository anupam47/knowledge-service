import { AppError } from '../../../shared/errors/app-error.js';

import type { CatalogSyncJobRepository } from '../jobs/catalog-sync-job.repository.js';

import type { CatalogSyncJob } from '../jobs/catalog-sync-job.types.js';

import type { ProcessedEventRepository } from '../events/processed-event.repository.js';

import type { CatalogSyncService } from './catalog-sync.service.js';

import {
  parseCatalogSyncRequestedEvent,
  type CatalogSyncRequestedEvent,
} from './catalog-sync.event.js';

export class InvalidCatalogMessageError extends AppError {
  constructor() {
    super('CATALOG_EVENT_INVALID', 400, 'Invalid catalogue synchronization message');
  }
}

export function parseCatalogSyncMessage(
  key: Buffer | null,
  value: Buffer | null,
): CatalogSyncRequestedEvent {
  if (key === null || value === null || value.byteLength > 4096) {
    throw new InvalidCatalogMessageError();
  }

  let event: CatalogSyncRequestedEvent;

  try {
    const input: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(value));

    event = parseCatalogSyncRequestedEvent(input);
  } catch {
    throw new InvalidCatalogMessageError();
  }

  if (key.toString('utf8') !== event.aggregateKey) {
    throw new InvalidCatalogMessageError();
  }

  return event;
}

// The caller must hold the job's session-level advisory lock.
export async function handleCatalogSyncMessage(
  event: CatalogSyncRequestedEvent,
  jobs: Pick<CatalogSyncJobRepository, 'claimQueued' | 'findById' | 'finishInterrupted'>,
  service: Pick<CatalogSyncService, 'runClaimedJob'>,
  processed: Pick<ProcessedEventRepository, 'findJobId'>,
  consumerGroup: string,
  finalize: (event: CatalogSyncRequestedEvent) => Promise<void>,
): Promise<CatalogSyncJob> {
  const jobId = event.payload.jobId;

  const previousJobId = await processed.findJobId(consumerGroup, event.eventId);

  if (previousJobId !== null && previousJobId !== jobId) {
    throw new InvalidCatalogMessageError();
  }

  const claimed = previousJobId === null ? await jobs.claimQueued(jobId) : null;

  let job: CatalogSyncJob | null;

  if (claimed !== null) {
    job = await service.runClaimedJob(claimed);
  } else {
    job = await jobs.findById(jobId);

    if (previousJobId === null && job?.id === jobId && job.status === 'running') {
      job = await jobs.finishInterrupted(jobId, event.eventId);

      if (job === null) {
        throw new AppError(
          'CATALOG_SYNC_STATE_CONFLICT',
          409,
          'Interrupted catalogue job transition rejected',
        );
      }
    }
  }

  if (job === null) {
    throw new AppError(
      'CATALOG_SYNC_JOB_NOT_FOUND',
      404,
      'Catalogue synchronization job not found',
    );
  }

  if (
    job.id !== jobId ||
    (job.status !== 'completed' && job.status !== 'partial' && job.status !== 'failed')
  ) {
    throw new AppError(
      'CATALOG_SYNC_STATE_CONFLICT',
      409,
      'Catalogue synchronization job is not terminal',
    );
  }

  if (previousJobId === null) {
    await finalize(event);
  }

  return job;
}
