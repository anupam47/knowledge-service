import type { PostgresQueryExecutor } from '../../../integrations/postgres/postgres.transaction.js';

import { AppError } from '../../../shared/errors/app-error.js';

export interface KafkaDelivery {
  consumerGroup: string;
  topic: string;
  partition: number;
  offset: string;
}

export interface DeadLetterInput extends KafkaDelivery {
  eventId: string | null;
  jobId: string | null;
  failureCode: string;
}

export class DeadLetterRepository {
  constructor(private readonly executor: PostgresQueryExecutor) {}

  async recordMalformed(delivery: KafkaDelivery): Promise<void> {
    await this.executor.query(
      `
        INSERT INTO knowledge.ingestion_dead_letters (
          consumer_group,
          source_topic,
          source_partition,
          source_offset,
          event_id,
          job_id,
          failure_code
        )
        VALUES (
          $1,
          $2,
          $3,
          $4::bigint,
          NULL,
          NULL,
          'CATALOG_EVENT_INVALID'
        )
        ON CONFLICT (
          consumer_group,
          source_topic,
          source_partition,
          source_offset
        )
        DO NOTHING
      `,
      [delivery.consumerGroup, delivery.topic, delivery.partition, delivery.offset],
    );
  }

  async create(input: DeadLetterInput): Promise<void> {
    const result = await this.executor.query(
      `
        INSERT INTO knowledge.ingestion_dead_letters (
          consumer_group,
          source_topic,
          source_partition,
          source_offset,
          event_id,
          job_id,
          failure_code
        )
        VALUES ($1, $2, $3, $4::bigint, $5, $6, $7)
      `,
      [
        input.consumerGroup,
        input.topic,
        input.partition,
        input.offset,
        input.eventId,
        input.jobId,
        input.failureCode,
      ],
    );

    if (result.rowCount !== 1) {
      throw new AppError('DATABASE_WRITE_FAILED', 500, 'Dead-letter record could not be created');
    }
  }

  async lockForReplay(jobId: string) {
    const result = await this.executor.query<{
      id: string;
      product_limit: number;
      category_limit: number;
      replayed_job_id: string | null;
    }>(
      `
        SELECT d.id, j.product_limit, j.category_limit, d.replayed_job_id
        FROM knowledge.ingestion_dead_letters d
        JOIN knowledge.catalog_sync_jobs j ON j.id = d.job_id
        JOIN knowledge.event_outbox o ON o.job_id = j.id AND o.event_id = d.event_id
        WHERE j.id = $1
          AND j.status IN ('failed', 'partial')
          AND d.consumer_group = 'knowledge.ingestion.worker.v1'
          AND d.source_topic = 'knowledge.ingestion.v1'
          AND NOT EXISTS (
            SELECT 1 FROM knowledge.catalog_sync_jobs child
            WHERE child.retry_of_job_id = j.id
          )
        FOR UPDATE OF d
      `,
      [jobId],
    );
    const row = result.rows[0];
    if (!row) {
      throw new AppError('CATALOG_REPLAY_NOT_FOUND', 404, 'No replayable catalogue failure found');
    }
    if (result.rows.length !== 1 || row.replayed_job_id !== null) {
      throw new AppError('CATALOG_REPLAY_CONFLICT', 409, 'Replay is unavailable for this job');
    }
    return row;
  }

  async linkReplay(id: string, jobId: string, actorId: string): Promise<void> {
    const result = await this.executor.query(
      `
        UPDATE knowledge.ingestion_dead_letters
        SET replayed_job_id = $2, replayed_by = $3, replayed_at = CURRENT_TIMESTAMP
        WHERE id = $1 AND replayed_job_id IS NULL
      `,
      [id, jobId, actorId],
    );
    if (result.rowCount !== 1) {
      throw new AppError('CATALOG_REPLAY_CONFLICT', 409, 'Replay could not be recorded');
    }
  }
}
