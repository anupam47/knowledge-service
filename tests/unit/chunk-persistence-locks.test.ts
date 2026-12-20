import { describe, expect, it } from 'vitest';

import type { QueryResult, QueryResultRow } from 'pg';

import type { PostgresQueryExecutor } from '../../src/integrations/postgres/postgres.transaction.js';

import { SourceRepository } from '../../src/modules/knowledge/sources/source.repository.js';

import { DocumentRepository } from '../../src/modules/knowledge/documents/document.repository.js';

const ID = '11111111-1111-4111-8111-111111111111';

function createExecutor() {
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

      return Promise.resolve({
        command: 'SELECT',

        rowCount: 0,

        oid: 0,

        fields: [],

        rows: [],
      });
    },
  };

  return {
    executor,
    calls,
  };
}

describe('Chunk persistence locking queries', () => {
  it('locks the source row using a parameterized query', async () => {
    const fixture = createExecutor();

    const repository = new SourceRepository(fixture.executor);

    await expect(repository.findByIdForUpdate(ID)).resolves.toBeNull();

    expect(fixture.calls).toHaveLength(1);

    expect(fixture.calls[0]?.statement).toContain('FOR UPDATE');

    expect(fixture.calls[0]?.statement).toContain('knowledge.sources');

    expect(fixture.calls[0]?.values).toEqual([ID]);
  });

  it('locks the document row using a parameterized query', async () => {
    const fixture = createExecutor();

    const repository = new DocumentRepository(fixture.executor);

    await expect(repository.findByIdForUpdate(ID)).resolves.toBeNull();

    expect(fixture.calls).toHaveLength(1);

    expect(fixture.calls[0]?.statement).toContain('FOR UPDATE');

    expect(fixture.calls[0]?.statement).toContain('knowledge.documents');

    expect(fixture.calls[0]?.values).toEqual([ID]);
  });
});
