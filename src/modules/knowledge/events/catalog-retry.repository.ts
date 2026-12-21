import type { PostgresQueryExecutor } from '../../../integrations/postgres/postgres.transaction.js';

import { AppError } from '../../../shared/errors/app-error.js';

import { MAX_CATALOG_SYNC_ATTEMPTS } from './catalog-retry.policy.js';

export interface CatalogAttempt {
  id: string;
  status: 'completed' | 'partial' | 'failed';
  failure_code: string | null;
  attempt_number: number;
}

export class CatalogRetryRepository {
  constructor(private readonly executor: PostgresQueryExecutor) {}

  async lockTerminalJob(jobId: string): Promise<CatalogAttempt> {
    const result = await this.executor.query<CatalogAttempt>(
      `
        SELECT
          id,
          status,
          failure_code,
          attempt_number
        FROM knowledge.catalog_sync_jobs
        WHERE id = $1
          AND status IN ('completed', 'partial', 'failed')
        FOR UPDATE
      `,
      [jobId],
    );

    const job = result.rows[0];

    if (!job) {
      throw new AppError(
        'CATALOG_SYNC_STATE_CONFLICT',
        409,
        'Terminal catalogue job is unavailable',
      );
    }

    return job;
  }

  async attempts(jobId: string) {
    const result = await this.executor.query<{
      jobId: string;
      attempt: number;
      status: string;
      failureCode: string | null;
      processedCount: number;
      selectedCount: number;
      deadLettered: boolean;
      replayedJobId: string | null;
      replayOfJobId: string | null;
    }>(
      `
        SELECT j.id AS "jobId", j.attempt_number AS attempt, j.status,
               j.failure_code AS "failureCode", j.processed_count AS "processedCount",
               j.selected_count AS "selectedCount",
               (d.id IS NOT NULL) AS "deadLettered",
               d.replayed_job_id AS "replayedJobId", parent.job_id AS "replayOfJobId"
        FROM knowledge.catalog_sync_jobs target
        JOIN knowledge.catalog_sync_jobs j
          ON COALESCE(j.retry_root_job_id, j.id) = COALESCE(target.retry_root_job_id, target.id)
        LEFT JOIN knowledge.ingestion_dead_letters d
          ON d.job_id = j.id AND d.consumer_group = 'knowledge.ingestion.worker.v1'
        LEFT JOIN knowledge.ingestion_dead_letters parent ON parent.replayed_job_id = j.id
        WHERE target.id = $1
        ORDER BY j.attempt_number
      `,
      [jobId],
    );
    return result.rows;
  }

  async findSnapshotJobId(jobId: string): Promise<string | null> {
    // Follow both automatic retries and manually authorized replay roots.
    const result = await this.executor.query<{ snapshot_job_id: string | null }>(
      `
        WITH RECURSIVE lineage(id) AS (
          SELECT id FROM knowledge.catalog_sync_jobs WHERE id = $1
          UNION
          SELECT COALESCE(j.retry_of_job_id, d.job_id)
          FROM lineage l
          JOIN knowledge.catalog_sync_jobs j ON j.id = l.id
          LEFT JOIN knowledge.ingestion_dead_letters d ON d.replayed_job_id = j.id
          WHERE COALESCE(j.retry_of_job_id, d.job_id) IS NOT NULL
        )
        SELECT (
          SELECT j.id FROM lineage l
          JOIN knowledge.catalog_sync_jobs j ON j.id = l.id
          LEFT JOIN knowledge.catalog_sync_snapshots s ON s.job_id = j.id
          WHERE j.id <> $1 AND j.selection_ready
          ORDER BY (s.job_id IS NOT NULL) DESC, j.started_at, j.id
          LIMIT 1
        ) AS snapshot_job_id
        FROM knowledge.catalog_sync_jobs WHERE id = $1
      `,
      [jobId],
    );
    const row = result.rows[0];
    if (!row) {
      throw new AppError('CATALOG_SYNC_STATE_CONFLICT', 409, 'Catalogue retry job is unavailable');
    }
    return row.snapshot_job_id;
  }

  async createRetry(jobId: string): Promise<string> {
    const result = await this.executor.query<{ id: string }>(
      `
        INSERT INTO knowledge.catalog_sync_jobs (
          product_limit,
          category_limit,
          status,
          attempt_number,
          retry_root_job_id,
          retry_of_job_id
        )
        SELECT
          product_limit,
          category_limit,
          'queued',
          attempt_number + 1,
          COALESCE(retry_root_job_id, id),
          id
        FROM knowledge.catalog_sync_jobs
        WHERE id = $1
          AND status IN ('partial', 'failed')
          AND attempt_number < $2
        RETURNING id
      `,
      [jobId, MAX_CATALOG_SYNC_ATTEMPTS],
    );

    const retry = result.rows[0];

    if (!retry) {
      throw new AppError(
        'CATALOG_SYNC_STATE_CONFLICT',
        409,
        'Catalogue retry could not be created',
      );
    }

    return retry.id;
  }
}
