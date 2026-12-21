import type { PostgresQueryExecutor } from '../../../integrations/postgres/postgres.transaction.js';

import { AppError } from '../../../shared/errors/app-error.js';

import { toCatalogSyncJob } from './catalog-sync-job.mapper.js';

import type {
  CatalogSyncJob,
  CatalogSyncJobInput,
  CatalogSyncJobRow,
  CatalogSyncRecordOutcome,
  CatalogSyncSelection,
} from './catalog-sync-job.types.js';

const JOB_COLUMNS = `
  id,
  source_system,
  status,
  product_limit,
  category_limit,
  selection_ready,
  selected_product_count,
  selected_category_count,
  selected_count,
  created_count,
  unchanged_count,
  stale_count,
  conflict_count,
  failed_count,
  processed_count,
  failure_code,
  started_at,
  updated_at,
  finished_at
`;

const CAN_COMPLETE = `
  $2::text IS NULL
  AND selection_ready = TRUE
  AND processed_count = selected_count
  AND conflict_count = 0
  AND failed_count = 0
`;

const MAX_SAMPLE_LIMIT = 100;

function isValidCount(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0 && value <= MAX_SAMPLE_LIMIT;
}

export class CatalogSyncJobRepository {
  constructor(private readonly executor: PostgresQueryExecutor) {}

  private async queryJob(
    statement: string,
    values: readonly unknown[],
  ): Promise<CatalogSyncJob | null> {
    const result = await this.executor.query<CatalogSyncJobRow>(statement, values);

    const row = result.rows[0];

    return row ? toCatalogSyncJob(row) : null;
  }

  async create(
    input: CatalogSyncJobInput,
    status: 'running' | 'queued' = 'running',
  ): Promise<CatalogSyncJob> {
    if (
      !isValidCount(input.productLimit) ||
      !isValidCount(input.categoryLimit) ||
      input.productLimit + input.categoryLimit === 0
    ) {
      throw new AppError(
        'CATALOG_SYNC_INVALID_LIMIT',
        400,
        'Invalid catalogue synchronization limits',
      );
    }

    const job = await this.queryJob(
      `
        INSERT INTO knowledge.catalog_sync_jobs (
          product_limit,
          category_limit,
          status
        )
        VALUES ($1, $2, $3)

        RETURNING ${JOB_COLUMNS}
      `,
      [input.productLimit, input.categoryLimit, status],
    );

    if (job === null) {
      throw new AppError(
        'DATABASE_WRITE_FAILED',
        500,
        'Catalogue synchronization job could not be created',
      );
    }

    return job;
  }

  async claimQueued(id: string): Promise<CatalogSyncJob | null> {
    return this.queryJob(
      `
        UPDATE knowledge.catalog_sync_jobs
        SET
          status = 'running',
          started_at = CURRENT_TIMESTAMP,
          updated_at = CURRENT_TIMESTAMP

        WHERE id = $1
          AND status = 'queued'

        RETURNING ${JOB_COLUMNS}
      `,
      [id],
    );
  }

  async findById(id: string): Promise<CatalogSyncJob | null> {
    return this.queryJob(
      `
        SELECT ${JOB_COLUMNS}
        FROM knowledge.catalog_sync_jobs
        WHERE id = $1
      `,
      [id],
    );
  }

  async setSelection(id: string, selection: CatalogSyncSelection): Promise<CatalogSyncJob | null> {
    if (!isValidCount(selection.productCount) || !isValidCount(selection.categoryCount)) {
      throw new AppError(
        'CATALOG_SYNC_INVALID_SELECTION',
        500,
        'Invalid catalogue synchronization selection',
      );
    }

    return this.queryJob(
      `
        UPDATE knowledge.catalog_sync_jobs
        SET
          selection_ready = TRUE,
          selected_product_count = $2,
          selected_category_count = $3,
          updated_at = CURRENT_TIMESTAMP

        WHERE id = $1
          AND status = 'running'
          AND selection_ready = FALSE
          AND $2 <= product_limit
          AND $3 <= category_limit

        RETURNING ${JOB_COLUMNS}
      `,
      [id, selection.productCount, selection.categoryCount],
    );
  }

  async recordOutcome(
    id: string,
    outcome: CatalogSyncRecordOutcome,
  ): Promise<CatalogSyncJob | null> {
    return this.queryJob(
      `
        UPDATE knowledge.catalog_sync_jobs
        SET
          created_count = created_count +
            CASE WHEN $2::text = 'created'
              THEN 1 ELSE 0 END,

          unchanged_count = unchanged_count +
            CASE WHEN $2::text = 'unchanged'
              THEN 1 ELSE 0 END,

          stale_count = stale_count +
            CASE WHEN $2::text = 'stale'
              THEN 1 ELSE 0 END,

          conflict_count = conflict_count +
            CASE WHEN $2::text = 'conflict'
              THEN 1 ELSE 0 END,

          failed_count = failed_count +
            CASE WHEN $2::text = 'failed'
              THEN 1 ELSE 0 END,

          updated_at = CURRENT_TIMESTAMP

        WHERE id = $1
          AND status = 'running'
          AND selection_ready = TRUE
          AND processed_count < selected_count
          AND $2::text IN (
            'created',
            'unchanged',
            'stale',
            'conflict',
            'failed'
          )

        RETURNING ${JOB_COLUMNS}
      `,
      [id, outcome],
    );
  }

  async finishInterrupted(jobId: string, eventId: string): Promise<CatalogSyncJob | null> {
    const result = await this.executor.query(
      `
        SELECT 1
        FROM knowledge.event_outbox
        WHERE event_id = $1
          AND job_id = $2
      `,
      [eventId, jobId],
    );

    if (result.rowCount !== 1) {
      throw new AppError(
        'CATALOG_SYNC_STATE_CONFLICT',
        409,
        'Interrupted job event identity could not be verified',
      );
    }

    return this.finish(jobId, 'CATALOG_SYNC_WORKER_INTERRUPTED');
  }

  async finish(id: string, failureCode: string | null = null): Promise<CatalogSyncJob | null> {
    if (failureCode !== null && !/^[A-Z][A-Z0-9_]{0,63}$/u.test(failureCode)) {
      throw new AppError(
        'CATALOG_SYNC_INVALID_FAILURE_CODE',
        500,
        'Invalid catalogue synchronization failure code',
      );
    }

    return this.queryJob(
      `
        UPDATE knowledge.catalog_sync_jobs
        SET
          status = CASE
            WHEN ${CAN_COMPLETE}
              THEN 'completed'
            WHEN (
              created_count
              + unchanged_count
              + stale_count
            ) > 0
              THEN 'partial'
            ELSE 'failed'
          END,

          failure_code = CASE
            WHEN ${CAN_COMPLETE}
              THEN NULL
            ELSE COALESCE(
              $2::text,
              'CATALOG_SYNC_INCOMPLETE'
            )
          END,

          finished_at = CURRENT_TIMESTAMP,
          updated_at = CURRENT_TIMESTAMP

        WHERE id = $1
          AND status = 'running'

        RETURNING ${JOB_COLUMNS}
      `,
      [id, failureCode],
    );
  }
}
