import type { QueryResult, QueryResultRow } from 'pg';

import { describe, expect, it } from 'vitest';

import type { PostgresQueryExecutor } from '../../src/integrations/postgres/postgres.transaction.js';

import { SourceRepository } from '../../src/modules/knowledge/sources/source.repository.js';

import type {
  SourceRow,
  SourceUpsertInput,
} from '../../src/modules/knowledge/sources/source.types.js';

const timestamp = new Date('2026-01-01T10:00:00.000Z');

const input: SourceUpsertInput = {
  sourceSystem: 'taans',
  entityType: 'product',
  externalId: 'aaaaaaaaaaaaaaaaaaaaaaaa',
  status: 'active',
  sourceUpdatedAt: timestamp,
};

const row: SourceRow = {
  id: '11111111-1111-4111-8111-111111111111',
  source_system: 'taans',
  entity_type: 'product',
  external_id: input.externalId,
  status: 'active',
  source_updated_at: timestamp,
  last_synced_at: timestamp,
  created_at: timestamp,
  updated_at: timestamp,
};

function createExecutor(source: SourceRow | null) {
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

      const rows = calls.length === 2 && source !== null ? [source as unknown as Row] : [];

      return Promise.resolve({
        command: calls.length === 1 ? 'INSERT' : 'SELECT',
        rowCount: rows.length,
        oid: 0,
        fields: [],
        rows,
      });
    },
  };

  return {
    executor,
    calls,
  };
}

describe('Source repository transactional locking', () => {
  it('ensures the source exists before locking it', async () => {
    const { executor, calls } = createExecutor(row);

    const repository = new SourceRepository(executor);

    await repository.lockForIngestion(input);

    expect(calls).toHaveLength(2);

    expect(calls[0]?.statement).toContain('INSERT INTO knowledge.sources');

    expect(calls[0]?.statement).toContain('DO NOTHING');

    expect(calls[0]?.values).toEqual([
      input.sourceSystem,
      input.entityType,
      input.externalId,
      input.status,
      input.sourceUpdatedAt,
    ]);
  });

  it('locks the source using its complete external identity', async () => {
    const { executor, calls } = createExecutor(row);

    const repository = new SourceRepository(executor);

    const source = await repository.lockForIngestion(input);

    expect(calls[1]?.statement).toContain('FOR UPDATE');

    expect(calls[1]?.values).toEqual([input.sourceSystem, input.entityType, input.externalId]);

    expect(source.id).toBe(row.id);
    expect(source.sourceUpdatedAt).toEqual(timestamp);
  });

  it('rejects a missing row after the insert attempt', async () => {
    const { executor } = createExecutor(null);

    const repository = new SourceRepository(executor);

    await expect(repository.lockForIngestion(input)).rejects.toThrow(
      'Knowledge source could not be locked',
    );
  });
});
