import type { QueryResult, QueryResultRow } from 'pg';

import { describe, expect, it } from 'vitest';

import type { PostgresQueryExecutor } from '../../src/integrations/postgres/postgres.transaction.js';

import { ProcessedEventRepository } from '../../src/modules/knowledge/events/processed-event.repository.js';

const GROUP = 'knowledge.ingestion.worker.v1';

const EVENT_ID = '11111111-1111-4111-8111-111111111111';

const JOB_ID = '22222222-2222-4222-8222-222222222222';

function createFixture(
  responses: {
    rows: QueryResultRow[];
    rowCount: number;
  }[],
) {
  const calls: {
    statement: string;
    values: readonly unknown[];
  }[] = [];

  const executor: PostgresQueryExecutor = {
    query<Row extends QueryResultRow>(
      statement: string,
      values: readonly unknown[] = [],
    ): Promise<QueryResult<Row>> {
      const response = responses[calls.length];

      calls.push({ statement, values });

      if (!response) {
        return Promise.reject(new Error('Unexpected database query'));
      }

      return Promise.resolve({
        command: 'SELECT',
        rows: response.rows as Row[],
        rowCount: response.rowCount,
        oid: 0,
        fields: [],
      });
    },
  };

  return {
    repository: new ProcessedEventRepository(executor),
    calls,
  };
}

describe('Processed event repository', () => {
  it('finds a processed event within its consumer group', async () => {
    const { repository, calls } = createFixture([{ rows: [{ job_id: JOB_ID }], rowCount: 1 }]);

    expect(await repository.findJobId(GROUP, EVENT_ID)).toBe(JOB_ID);

    expect(calls[0]?.values).toEqual([GROUP, EVENT_ID]);
  });

  it('returns null for an unprocessed event', async () => {
    const { repository } = createFixture([{ rows: [], rowCount: 0 }]);

    expect(await repository.findJobId(GROUP, EVENT_ID)).toBeNull();
  });

  it('records only terminal jobs with conflict protection', async () => {
    const { repository, calls } = createFixture([{ rows: [], rowCount: 1 }]);

    await repository.recordTerminal(GROUP, EVENT_ID, JOB_ID);

    expect(calls[0]?.statement).toContain("AND status IN ('completed', 'partial', 'failed')");

    expect(calls[0]?.statement).toContain('ON CONFLICT (consumer_group, event_id)');

    expect(calls[0]?.values).toEqual([GROUP, EVENT_ID, JOB_ID]);
  });

  it('accepts repeated recording of the same completed event', async () => {
    const { repository } = createFixture([
      { rows: [], rowCount: 0 },
      { rows: [{ job_id: JOB_ID }], rowCount: 1 },
    ]);

    await expect(repository.recordTerminal(GROUP, EVENT_ID, JOB_ID)).resolves.toBeUndefined();
  });

  it('rejects recording when no terminal job exists', async () => {
    const { repository } = createFixture([
      { rows: [], rowCount: 0 },
      { rows: [], rowCount: 0 },
    ]);

    await expect(repository.recordTerminal(GROUP, EVENT_ID, JOB_ID)).rejects.toMatchObject({
      code: 'CATALOG_SYNC_STATE_CONFLICT',
    });
  });

  it('rejects an event recorded against another job', async () => {
    const { repository } = createFixture([
      { rows: [], rowCount: 0 },
      {
        rows: [{ job_id: '99999999-9999-4999-8999-999999999999' }],
        rowCount: 1,
      },
    ]);

    await expect(repository.recordTerminal(GROUP, EVENT_ID, JOB_ID)).rejects.toMatchObject({
      code: 'CATALOG_SYNC_STATE_CONFLICT',
    });
  });
});
