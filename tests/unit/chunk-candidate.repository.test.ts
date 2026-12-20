import { describe, expect, it } from 'vitest';

import type { QueryResult, QueryResultRow } from 'pg';

import type { PostgresQueryExecutor } from '../../src/integrations/postgres/postgres.transaction.js';

import { ChunkCandidateRepository } from '../../src/modules/knowledge/chunks/chunk-candidate.repository.js';

const DOCUMENT_ID = '11111111-1111-4111-8111-111111111111';

function createFixture() {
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

      // Fixed query result for the repository unit test.
      const rows = [
        {
          document_id: DOCUMENT_ID,

          entity_type: 'category',

          revision: 2,
        },
      ] as unknown as Row[];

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
    repository: new ChunkCandidateRepository(executor),

    calls,
  };
}

describe('Chunk candidate repository', () => {
  it('selects and maps bounded latest draft candidates', async () => {
    const fixture = createFixture();

    const result = await fixture.repository.findCandidates({
      entityType: 'category',

      limit: 3,

      includeExisting: false,
    });

    expect(result).toEqual([
      {
        documentId: DOCUMENT_ID,

        entityType: 'category',

        revision: 2,
      },
    ]);

    expect(fixture.calls[0]?.values).toEqual(['category', 3, false]);

    expect(fixture.calls[0]?.statement).toContain('JOIN LATERAL');

    expect(fixture.calls[0]?.statement).toContain("s.status = 'active'");

    expect(fixture.calls[0]?.statement).toContain('latest.is_current = FALSE');

    expect(fixture.calls[0]?.statement).toContain('NOT EXISTS');

    expect(fixture.calls[0]?.statement).toContain('LIMIT $2');
  });

  it('supports all entity types and existing chunks', async () => {
    const fixture = createFixture();

    await fixture.repository.findCandidates({
      entityType: 'all',

      limit: 10,

      includeExisting: true,
    });

    expect(fixture.calls[0]?.values).toEqual([null, 10, true]);
  });

  it('rejects invalid limits before querying', async () => {
    const fixture = createFixture();

    await expect(
      fixture.repository.findCandidates({
        entityType: 'all',

        limit: 101,

        includeExisting: false,
      }),
    ).rejects.toMatchObject({
      code: 'CHUNK_SELECTION_INVALID',
    });

    expect(fixture.calls).toHaveLength(0);
  });
});
