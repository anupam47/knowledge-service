import type { PostgresQueryExecutor } from '../../../integrations/postgres/postgres.transaction.js';

import { AppError } from '../../../shared/errors/app-error.js';

export class ProcessedEventRepository {
  constructor(private readonly executor: PostgresQueryExecutor) {}

  async findJobId(consumerGroup: string, eventId: string): Promise<string | null> {
    const result = await this.executor.query<{ job_id: string }>(
      `
        SELECT job_id
        FROM knowledge.processed_events
        WHERE consumer_group = $1
          AND event_id = $2
      `,
      [consumerGroup, eventId],
    );

    return result.rows[0]?.job_id ?? null;
  }

  async recordTerminal(consumerGroup: string, eventId: string, jobId: string): Promise<void> {
    const result = await this.executor.query(
      `
        INSERT INTO knowledge.processed_events (
          consumer_group,
          event_id,
          job_id
        )
        SELECT $1, $2, id
        FROM knowledge.catalog_sync_jobs
        WHERE id = $3
          AND status IN ('completed', 'partial', 'failed')
        ON CONFLICT (consumer_group, event_id)
        DO NOTHING
      `,
      [consumerGroup, eventId, jobId],
    );

    if (result.rowCount === 1) {
      return;
    }

    const existing = await this.findJobId(consumerGroup, eventId);

    if (existing === jobId) {
      return;
    }

    throw new AppError('CATALOG_SYNC_STATE_CONFLICT', 409, 'Processed event could not be recorded');
  }
}
