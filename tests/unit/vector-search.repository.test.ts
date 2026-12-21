import type { QueryResult, QueryResultRow } from 'pg';

import { describe, expect, it } from 'vitest';

import type { PostgresQueryExecutor } from '../../src/integrations/postgres/postgres.transaction.js';

import { VectorSearchRepository } from '../../src/modules/knowledge/retrieval/vector-search.repository.js';

import type {
  VectorSearchInput,
  VectorSearchRow,
} from '../../src/modules/knowledge/retrieval/vector-search.types.js';

const PROFILE_ID = '30000000-0000-4000-8000-000000000001';

const INPUT: VectorSearchInput = {
  profile: {
    id: PROFILE_ID,
    dimensions: 3,
  },
  vector: [1, 0, 0],
  limit: 10,
};

const ROW: VectorSearchRow = {
  chunk_id: '20000000-0000-4000-8000-000000000001',
  document_id: '10000000-0000-4000-8000-000000000001',
  source_id: '40000000-0000-4000-8000-000000000001',
  source_system: 'taans',
  entity_type: 'product',
  external_id: 'a'.repeat(24),
  title: 'Cotton T-shirt',
  chunk_index: 0,
  content: 'A comfortable cotton T-shirt.',
  cosine_distance: 0.25,
};

class FakeExecutor implements PostgresQueryExecutor {
  readonly calls: {
    statement: string;
    values: readonly unknown[];
  }[] = [];

  constructor(private readonly rows: VectorSearchRow[] = []) {}

  query<Row extends QueryResultRow>(
    statement: string,
    values: readonly unknown[] = [],
  ): Promise<QueryResult<Row>> {
    this.calls.push({
      statement,
      values: [...values],
    });

    return Promise.resolve({
      command: 'SELECT',
      rowCount: this.rows.length,
      oid: 0,
      rows: this.rows as unknown as Row[],
      fields: [],
    });
  }
}

describe('Vector search repository', () => {
  it('executes parameterized vector search and maps the result', async () => {
    const executor = new FakeExecutor([ROW]);
    const repository = new VectorSearchRepository(executor);

    const result = await repository.search(INPUT);

    expect(result).toEqual([
      {
        chunkId: ROW.chunk_id,
        documentId: ROW.document_id,
        sourceId: ROW.source_id,
        sourceSystem: ROW.source_system,
        entityType: ROW.entity_type,
        externalId: ROW.external_id,
        title: ROW.title,
        chunkIndex: ROW.chunk_index,
        content: ROW.content,
        cosineDistance: 0.25,
        cosineSimilarity: 0.75,
      },
    ]);

    expect(executor.calls[0]?.values).toEqual([PROFILE_ID, 3, '[1,0,0]', 10, null, null]);
  });

  it('passes both catalogue filters as SQL parameters', async () => {
    const executor = new FakeExecutor();
    const repository = new VectorSearchRepository(executor);

    const externalId = 'b'.repeat(24);

    await repository.search({
      ...INPUT,
      filters: {
        entityType: 'product',
        externalId,
      },
    });

    expect(executor.calls[0]?.values).toEqual([
      PROFILE_ID,
      3,
      '[1,0,0]',
      10,
      'product',
      externalId,
    ]);
  });

  it('supports an entity type filter independently', async () => {
    const executor = new FakeExecutor();
    const repository = new VectorSearchRepository(executor);

    await repository.search({
      ...INPUT,
      filters: {
        entityType: 'category',
      },
    });

    expect(executor.calls[0]?.values).toEqual([PROFILE_ID, 3, '[1,0,0]', 10, 'category', null]);
  });

  it('supports an external identity filter independently', async () => {
    const executor = new FakeExecutor();
    const repository = new VectorSearchRepository(executor);

    const externalId = 'c'.repeat(24);

    await repository.search({
      ...INPUT,
      filters: {
        externalId,
      },
    });

    expect(executor.calls[0]?.values).toEqual([PROFILE_ID, 3, '[1,0,0]', 10, null, externalId]);
  });

  it('defaults the top-K limit to five', async () => {
    const executor = new FakeExecutor();
    const repository = new VectorSearchRepository(executor);

    await repository.search({
      profile: INPUT.profile,
      vector: INPUT.vector,
    });

    expect(executor.calls[0]?.values).toEqual([PROFILE_ID, 3, '[1,0,0]', 5, null, null]);
  });

  it('filters eligible knowledge and orders results deterministically', async () => {
    const executor = new FakeExecutor();
    const repository = new VectorSearchRepository(executor);

    await repository.search(INPUT);

    const statement = executor.calls[0]?.statement;

    expect(statement).toContain('OPERATOR(public.<=>)');
    expect(statement).toContain('e.profile_id = $1');
    expect(statement).toContain('e.dimensions = $2');
    expect(statement).toContain('d.is_current = TRUE');
    expect(statement).toContain("s.status = 'active'");
    expect(statement).toContain("(c.metadata->>'accessScope') = 'authenticated_catalog'");
    expect(statement).toContain('($5::text IS NULL OR s.entity_type = $5::text)');
    expect(statement).toContain('($6::text IS NULL OR s.external_id = $6::text)');
    expect(statement).toContain('ORDER BY cosine_distance ASC, c.id ASC');
    expect(statement).toContain('LIMIT $4');
  });

  it.each([0, 51, 1.5, Number.NaN])('rejects invalid search limit: %s', async (limit) => {
    const executor = new FakeExecutor();
    const repository = new VectorSearchRepository(executor);

    await expect(
      repository.search({
        ...INPUT,
        limit,
      }),
    ).rejects.toMatchObject({
      code: 'INVALID_VECTOR_SEARCH_LIMIT',
    });

    expect(executor.calls).toHaveLength(0);
  });

  it('rejects invalid query vector dimensions before SQL', async () => {
    const executor = new FakeExecutor();
    const repository = new VectorSearchRepository(executor);

    await expect(
      repository.search({
        ...INPUT,
        vector: [1, 0],
      }),
    ).rejects.toMatchObject({
      code: 'INVALID_EMBEDDING_VECTOR',
    });

    expect(executor.calls).toHaveLength(0);
  });

  it('returns an empty array when no eligible knowledge exists', async () => {
    const repository = new VectorSearchRepository(new FakeExecutor());

    await expect(repository.search(INPUT)).resolves.toEqual([]);
  });

  it('preserves negative cosine similarity', async () => {
    const repository = new VectorSearchRepository(
      new FakeExecutor([
        {
          ...ROW,
          cosine_distance: 2,
        },
      ]),
    );

    const result = await repository.search(INPUT);

    expect(result[0]?.cosineDistance).toBe(2);
    expect(result[0]?.cosineSimilarity).toBe(-1);
  });
});
