import { randomUUID } from 'node:crypto';

import type { PostgresQueryExecutor } from '../../../integrations/postgres/postgres.transaction.js';

import { AppError } from '../../../shared/errors/app-error.js';

import type { CatalogSyncRequestedEvent } from '../ingestion/catalog-sync.event.js';

interface OutboxClaimRow {
  event_id: string;
  job_id: string;
  envelope: unknown;
  lease_token: string;
  attempt_count: number;
}

export interface ClaimedOutboxEvent {
  eventId: string;
  jobId: string;
  envelope: unknown;
  leaseToken: string;
  attemptCount: number;
}

export class EventOutboxRepository {
  constructor(private readonly executor: PostgresQueryExecutor) {}

  async enqueue(event: CatalogSyncRequestedEvent, delayMs = 0): Promise<void> {
    if (!Number.isSafeInteger(delayMs) || delayMs < 0 || delayMs > 300_000) {
      throw new RangeError('Invalid outbox scheduling delay');
    }

    const result = await this.executor.query(
      `
        INSERT INTO knowledge.event_outbox (
          event_id,
          job_id,
          envelope,
          available_at
        )
        VALUES (
          $1,
          $2,
          $3::jsonb,
          CURRENT_TIMESTAMP + ($4::integer * INTERVAL '1 millisecond')
        )
      `,
      [event.eventId, event.payload.jobId, JSON.stringify(event), delayMs],
    );

    if (result.rowCount !== 1) {
      throw new AppError('DATABASE_WRITE_FAILED', 500, 'Outbox event could not be created');
    }
  }

  async claimNext(leaseMs = 60_000): Promise<ClaimedOutboxEvent | null> {
    if (!Number.isSafeInteger(leaseMs) || leaseMs < 1 || leaseMs > 300_000) {
      throw new RangeError('Invalid outbox lease duration');
    }

    const result = await this.executor.query<OutboxClaimRow>(
      `
        WITH candidate AS (
          SELECT event_id
          FROM knowledge.event_outbox
          WHERE published_at IS NULL
            AND available_at <= CURRENT_TIMESTAMP
            AND (
              lease_expires_at IS NULL
              OR lease_expires_at <= CURRENT_TIMESTAMP
            )
          ORDER BY available_at, created_at, event_id
          LIMIT 1
          FOR UPDATE SKIP LOCKED
        )
        UPDATE knowledge.event_outbox AS outbox
        SET
          lease_token = $1,
          lease_expires_at =
            CURRENT_TIMESTAMP + ($2::integer * INTERVAL '1 millisecond'),
          attempt_count = outbox.attempt_count + 1
        FROM candidate
        WHERE outbox.event_id = candidate.event_id
        RETURNING
          outbox.event_id,
          outbox.job_id,
          outbox.envelope,
          outbox.lease_token,
          outbox.attempt_count
      `,
      [randomUUID(), leaseMs],
    );

    const row = result.rows[0];

    if (!row) {
      return null;
    }

    return {
      eventId: row.event_id,
      jobId: row.job_id,
      envelope: row.envelope,
      leaseToken: row.lease_token,
      attemptCount: row.attempt_count,
    };
  }

  async markPublished(eventId: string, leaseToken: string): Promise<boolean> {
    const result = await this.executor.query(
      `
        UPDATE knowledge.event_outbox
        SET
          published_at = CURRENT_TIMESTAMP,
          lease_token = NULL,
          lease_expires_at = NULL,
          last_error_code = NULL
        WHERE event_id = $1
          AND lease_token = $2
          AND published_at IS NULL
      `,
      [eventId, leaseToken],
    );

    return result.rowCount === 1;
  }

  async reschedule(eventId: string, leaseToken: string, delayMs: number): Promise<boolean> {
    if (!Number.isSafeInteger(delayMs) || delayMs < 1 || delayMs > 300_000) {
      throw new RangeError('Invalid outbox retry delay');
    }

    const result = await this.executor.query(
      `
        UPDATE knowledge.event_outbox
        SET
          available_at =
            CURRENT_TIMESTAMP + ($3::integer * INTERVAL '1 millisecond'),
          lease_token = NULL,
          lease_expires_at = NULL,
          last_error_code = 'CATALOG_SYNC_PUBLISH_FAILED'
        WHERE event_id = $1
          AND lease_token = $2
          AND published_at IS NULL
      `,
      [eventId, leaseToken, delayMs],
    );

    return result.rowCount === 1;
  }
}
