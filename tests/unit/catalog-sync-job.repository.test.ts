import type { QueryResult, QueryResultRow } from 'pg';

import { describe, expect, it } from 'vitest';

import type { PostgresQueryExecutor } from '../../src/integrations/postgres/postgres.transaction.js';

import { CatalogSyncJobRepository } from '../../src/modules/knowledge/jobs/catalog-sync-job.repository.js';

import type {
  CatalogSyncJobRow,
  CatalogSyncRecordOutcome,
} from '../../src/modules/knowledge/jobs/catalog-sync-job.types.js';

const JOB_ID = '11111111-1111-4111-8111-111111111111';

const timestamp = new Date('2026-01-01T10:00:00.000Z');

function createRow(overrides: Partial<CatalogSyncJobRow> = {}): CatalogSyncJobRow {
  return {
    id: JOB_ID,
    source_system: 'taans',
    status: 'running',

    product_limit: 20,
    category_limit: 10,

    selection_ready: false,

    selected_product_count: 0,
    selected_category_count: 0,
    selected_count: 0,

    created_count: 0,
    unchanged_count: 0,
    stale_count: 0,
    conflict_count: 0,
    failed_count: 0,

    processed_count: 0,

    failure_code: null,

    started_at: timestamp,
    updated_at: timestamp,
    finished_at: null,

    ...overrides,
  };
}

function createFixture(row: CatalogSyncJobRow | null = createRow()) {
  const calls: {
    statement: string;
    values: readonly unknown[];
  }[] = [];

  const executor: PostgresQueryExecutor = {
    query<Row extends QueryResultRow>(
      statement: string,
      values: readonly unknown[] = [],
    ): Promise<QueryResult<Row>> {
      calls.push({
        statement,
        values,
      });

      const rows = row === null ? [] : [row as unknown as Row];

      return Promise.resolve({
        command: 'SELECT',
        rows,
        rowCount: rows.length,
        oid: 0,
        fields: [],
      });
    },
  };

  return {
    repository: new CatalogSyncJobRepository(executor),
    calls,
  };
}

describe('Catalogue synchronization job repository', () => {
  it('creates and maps a running job', async () => {
    const { repository, calls } = createFixture();

    const job = await repository.create({
      productLimit: 20,
      categoryLimit: 10,
    });

    expect(job).toMatchObject({
      id: JOB_ID,
      sourceSystem: 'taans',
      status: 'running',
      productLimit: 20,
      categoryLimit: 10,
      selectionReady: false,
      processedCount: 0,
      finishedAt: null,
    });

    expect(calls[0]?.statement).toContain('INSERT INTO knowledge.catalog_sync_jobs');

    expect(calls[0]?.values).toEqual([20, 10, 'running']);
  });

  it('rejects invalid or empty job scopes before SQL', async () => {
    const { repository, calls } = createFixture();

    const invalidInputs = [
      { productLimit: 0, categoryLimit: 0 },
      { productLimit: -1, categoryLimit: 10 },
      { productLimit: 101, categoryLimit: 10 },
      { productLimit: 1.5, categoryLimit: 10 },
      { productLimit: 20, categoryLimit: 101 },
      { productLimit: Infinity, categoryLimit: 10 },
    ];

    for (const input of invalidInputs) {
      await expect(repository.create(input)).rejects.toThrow(
        'Invalid catalogue synchronization limits',
      );
    }

    expect(calls).toHaveLength(0);
  });

  it('allows product-only synchronization', async () => {
    const { repository, calls } = createFixture(
      createRow({
        category_limit: 0,
      }),
    );

    await repository.create({
      productLimit: 20,
      categoryLimit: 0,
    });

    expect(calls[0]?.values).toEqual([20, 0, 'running']);
  });

  it('rejects job creation without a returned row', async () => {
    const { repository } = createFixture(null);

    await expect(
      repository.create({
        productLimit: 20,
        categoryLimit: 10,
      }),
    ).rejects.toThrow('Catalogue synchronization job could not be created');
  });

  it('creates a queued asynchronous job', async () => {
    const { repository, calls } = createFixture(
      createRow({
        status: 'queued',
      }),
    );

    const job = await repository.create(
      {
        productLimit: 20,
        categoryLimit: 10,
      },
      'queued',
    );

    expect(job.status).toBe('queued');
    expect(calls[0]?.values).toEqual([20, 10, 'queued']);
  });

  it('atomically claims a queued job', async () => {
    const { repository, calls } = createFixture();

    const job = await repository.claimQueued(JOB_ID);

    expect(job?.status).toBe('running');
    expect(calls[0]?.statement).toContain("status = 'running'");
    expect(calls[0]?.statement).toContain("AND status = 'queued'");
    expect(calls[0]?.values).toEqual([JOB_ID]);
  });

  it('returns null when a job cannot be claimed', async () => {
    const { repository } = createFixture(null);

    expect(await repository.claimQueued(JOB_ID)).toBeNull();
  });

  it('finds a job by identity', async () => {
    const { repository, calls } = createFixture();

    const job = await repository.findById(JOB_ID);

    expect(job?.id).toBe(JOB_ID);

    expect(calls[0]?.values).toEqual([JOB_ID]);
  });

  it('returns null for an unknown job', async () => {
    const { repository } = createFixture(null);

    expect(await repository.findById(JOB_ID)).toBeNull();
  });

  it('establishes a bounded job selection', async () => {
    const { repository, calls } = createFixture(
      createRow({
        selection_ready: true,
        selected_product_count: 15,
        selected_category_count: 5,
        selected_count: 20,
      }),
    );

    const job = await repository.setSelection(JOB_ID, {
      productCount: 15,
      categoryCount: 5,
    });

    expect(job?.selectionReady).toBe(true);
    expect(job?.selectedCount).toBe(20);

    expect(calls[0]?.statement).toContain('AND selection_ready = FALSE');

    expect(calls[0]?.statement).toContain('AND $2 <= product_limit');

    expect(calls[0]?.statement).toContain('AND $3 <= category_limit');

    expect(calls[0]?.values).toEqual([JOB_ID, 15, 5]);
  });

  it('rejects invalid selection counts before SQL', async () => {
    const { repository, calls } = createFixture();

    await expect(
      repository.setSelection(JOB_ID, {
        productCount: -1,
        categoryCount: 5,
      }),
    ).rejects.toThrow('Invalid catalogue synchronization selection');

    expect(calls).toHaveLength(0);
  });

  it('records every supported ingestion outcome', async () => {
    const { repository, calls } = createFixture();

    const outcomes: CatalogSyncRecordOutcome[] = [
      'created',
      'unchanged',
      'stale',
      'conflict',
      'failed',
    ];

    for (const outcome of outcomes) {
      await repository.recordOutcome(JOB_ID, outcome);
    }

    expect(calls.map((call) => call.values)).toEqual(outcomes.map((outcome) => [JOB_ID, outcome]));

    expect(calls[0]?.statement).toContain('AND processed_count < selected_count');

    expect(calls[0]?.statement).toContain("AND status = 'running'");
  });

  it('returns null for a rejected progress transition', async () => {
    const { repository } = createFixture(null);

    expect(await repository.recordOutcome(JOB_ID, 'created')).toBeNull();
  });

  it('finishes a successful job', async () => {
    const { repository, calls } = createFixture(
      createRow({
        status: 'completed',
        selection_ready: true,
        selected_product_count: 2,
        selected_count: 2,
        created_count: 1,
        unchanged_count: 1,
        processed_count: 2,
        finished_at: timestamp,
      }),
    );

    const job = await repository.finish(JOB_ID);

    expect(job?.status).toBe('completed');
    expect(job?.failureCode).toBeNull();
    expect(job?.finishedAt).toEqual(timestamp);

    expect(calls[0]?.values).toEqual([JOB_ID, null]);
  });

  it('persists a safe failure code during finalization', async () => {
    const { repository, calls } = createFixture(
      createRow({
        status: 'failed',
        failure_code: 'CATALOG_RATE_LIMITED',
        finished_at: timestamp,
      }),
    );

    const job = await repository.finish(JOB_ID, 'CATALOG_RATE_LIMITED');

    expect(job?.status).toBe('failed');
    expect(job?.failureCode).toBe('CATALOG_RATE_LIMITED');

    expect(calls[0]?.values).toEqual([JOB_ID, 'CATALOG_RATE_LIMITED']);
  });

  it('rejects invalid failure codes before SQL', async () => {
    const { repository, calls } = createFixture();

    await expect(repository.finish(JOB_ID, 'Unsafe error message with details')).rejects.toThrow(
      'Invalid catalogue synchronization failure code',
    );

    expect(calls).toHaveLength(0);
  });

  it('returns null when a job was already finalized', async () => {
    const { repository } = createFixture(null);

    expect(await repository.finish(JOB_ID)).toBeNull();
  });
});
