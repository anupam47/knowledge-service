import { AppError } from '../../../shared/errors/app-error.js';

import {
  parseCatalogSyncRequestedEvent,
  type CatalogSyncRequestedEvent,
} from '../ingestion/catalog-sync.event.js';

import type { EventOutboxRepository } from './event-outbox.repository.js';

export type OutboxPublishResult =
  | { status: 'idle' }
  | {
      status: 'published' | 'rescheduled' | 'lease_lost';
      eventId: string;
      jobId: string;
      attemptCount: number;
    };

export class OutboxPublisherService {
  constructor(
    private readonly outbox: Pick<
      EventOutboxRepository,
      'claimNext' | 'markPublished' | 'reschedule'
    >,

    private readonly publish: (event: CatalogSyncRequestedEvent) => Promise<void>,
  ) {}

  async publishNext(): Promise<OutboxPublishResult> {
    const claim = await this.outbox.claimNext();

    if (claim === null) {
      return { status: 'idle' };
    }

    const event = parseCatalogSyncRequestedEvent(claim.envelope);

    if (event.eventId !== claim.eventId || event.payload.jobId !== claim.jobId) {
      throw new AppError('CATALOG_EVENT_INVALID', 500, 'Outbox event identity mismatch');
    }

    const details = {
      eventId: claim.eventId,
      jobId: claim.jobId,
      attemptCount: claim.attemptCount,
    };

    try {
      await this.publish(event);
    } catch {
      const delayMs = Math.min(60_000, 1000 * 2 ** Math.min(claim.attemptCount - 1, 6));

      const rescheduled = await this.outbox.reschedule(claim.eventId, claim.leaseToken, delayMs);

      return {
        ...details,
        status: rescheduled ? 'rescheduled' : 'lease_lost',
      };
    }

    const marked = await this.outbox.markPublished(claim.eventId, claim.leaseToken);

    return {
      ...details,
      status: marked ? 'published' : 'lease_lost',
    };
  }
}
