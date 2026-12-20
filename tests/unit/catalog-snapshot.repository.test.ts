import type { QueryResult, QueryResultRow } from 'pg';

import { describe, expect, it } from 'vitest';

import type { PostgresQueryExecutor } from '../../src/integrations/postgres/postgres.transaction.js';

import { CatalogSnapshotRepository } from '../../src/modules/knowledge/snapshots/catalog-snapshot.repository.js';

import type { CatalogSnapshotRow } from '../../src/modules/knowledge/snapshots/catalog-snapshot.types.js';

const JOB_ID = '11111111-1111-4111-8111-111111111111';

const reference = {
  key: `${JOB_ID}.json`,
  sizeBytes: 1024,
  sha256: 'a'.repeat(64),
};

const timestamp = new Date('2026-01-01T10:00:00.000Z');

const row: CatalogSnapshotRow = {
  job_id: JOB_ID,
  storage_provider: 'local',
  storage_key: reference.key,
  size_bytes: reference.sizeBytes,
  sha256: reference.sha256,
  created_at: timestamp,
};

function createFixture(snapshotRow: CatalogSnapshotRow | null) {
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

      const rows = snapshotRow === null ? [] : [snapshotRow as unknown as Row];

      return Promise.resolve({
        command: 'SELECT',
        rowCount: rows.length,
        oid: 0,
        fields: [],
        rows,
      });
    },
  };

  return {
    repository: new CatalogSnapshotRepository(executor),
    calls,
  };
}

describe('Catalogue snapshot repository', () => {
  it('creates and maps a durable snapshot reference', async () => {
    const { repository, calls } = createFixture(row);

    const record = await repository.create(JOB_ID, reference);

    expect(record).toEqual({
      jobId: JOB_ID,
      storageProvider: 'local',
      reference,
      createdAt: timestamp,
    });

    expect(calls[0]?.statement).toContain('INSERT INTO knowledge.catalog_sync_snapshots');

    expect(calls[0]?.values).toEqual([
      JOB_ID,
      reference.key,
      reference.sizeBytes,
      reference.sha256,
    ]);
  });

  it('finds a snapshot reference by job ID', async () => {
    const { repository, calls } = createFixture(row);

    const record = await repository.findByJobId(JOB_ID);

    expect(record?.reference).toEqual(reference);

    expect(calls[0]?.values).toEqual([JOB_ID]);
  });

  it('returns null for a job without a snapshot', async () => {
    const { repository } = createFixture(null);

    expect(await repository.findByJobId(JOB_ID)).toBeNull();
  });

  it('rejects insertion without a returned row', async () => {
    const { repository } = createFixture(null);

    await expect(repository.create(JOB_ID, reference)).rejects.toThrow(
      'Catalogue snapshot reference could not be stored',
    );
  });
});
