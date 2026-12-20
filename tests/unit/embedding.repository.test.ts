import type { QueryResult, QueryResultRow } from 'pg';

import { describe, expect, it } from 'vitest';

import type { PostgresQueryExecutor } from '../../src/integrations/postgres/postgres.transaction.js';

import { EmbeddingRepository } from '../../src/modules/knowledge/embeddings/embedding.repository.js';

import type {
  ChunkEmbeddingRow,
  CreateChunkEmbeddingInput,
  EmbeddingProfileReference,
} from '../../src/modules/knowledge/embeddings/chunk-embedding.types.js';

const DOCUMENT_ID = '10000000-0000-4000-8000-000000000001';
const FIRST_CHUNK_ID = '20000000-0000-4000-8000-000000000001';
const SECOND_CHUNK_ID = '20000000-0000-4000-8000-000000000002';
const PROFILE_ID = '30000000-0000-4000-8000-000000000001';

const CREATED_AT = new Date('2026-01-01T10:00:00.000Z');

const PROFILE: EmbeddingProfileReference = {
  id: PROFILE_ID,
  dimensions: 3,
};

const FIRST: CreateChunkEmbeddingInput = {
  chunkId: FIRST_CHUNK_ID,
  vector: [1, 0, 0],
};

const SECOND: CreateChunkEmbeddingInput = {
  chunkId: SECOND_CHUNK_ID,
  vector: [0, 1, 0],
};

function createRow(chunkId: string): ChunkEmbeddingRow {
  return {
    chunk_id: chunkId,
    profile_id: PROFILE_ID,
    dimensions: 3,
    created_at: CREATED_AT,
  };
}

class FakeExecutor implements PostgresQueryExecutor {
  readonly calls: {
    statement: string;
    values: readonly unknown[];
  }[] = [];

  constructor(private readonly rows: ChunkEmbeddingRow[] = []) {}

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

describe('Embedding repository', () => {
  it('inserts and maps a batch using one parameterized statement', async () => {
    const executor = new FakeExecutor([createRow(FIRST_CHUNK_ID), createRow(SECOND_CHUNK_ID)]);

    const repository = new EmbeddingRepository(executor);

    const stored = await repository.insertMany(PROFILE, [FIRST, SECOND]);

    expect(stored).toEqual([
      {
        chunkId: FIRST_CHUNK_ID,
        profileId: PROFILE_ID,
        dimensions: 3,
        createdAt: CREATED_AT,
      },
      {
        chunkId: SECOND_CHUNK_ID,
        profileId: PROFILE_ID,
        dimensions: 3,
        createdAt: CREATED_AT,
      },
    ]);

    expect(executor.calls).toHaveLength(1);

    expect(executor.calls[0]?.statement).toContain('embedding_input.embedding::public.vector');

    expect(executor.calls[0]?.values).toEqual([
      PROFILE_ID,
      3,
      JSON.stringify([
        {
          chunk_id: FIRST_CHUNK_ID,
          embedding: '[1,0,0]',
        },
        {
          chunk_id: SECOND_CHUNK_ID,
          embedding: '[0,1,0]',
        },
      ]),
    ]);
  });

  it('validates the entire batch before executing SQL', async () => {
    const executor = new FakeExecutor();
    const repository = new EmbeddingRepository(executor);

    await expect(
      repository.insertMany(PROFILE, [
        FIRST,
        {
          ...SECOND,
          vector: [1, 0],
        },
      ]),
    ).rejects.toMatchObject({
      code: 'INVALID_EMBEDDING_VECTOR',
    });

    expect(executor.calls).toHaveLength(0);
  });

  it('returns an empty result without querying for an empty batch', async () => {
    const executor = new FakeExecutor();
    const repository = new EmbeddingRepository(executor);

    await expect(repository.insertMany(PROFILE, [])).resolves.toEqual([]);

    expect(executor.calls).toHaveLength(0);
  });

  it('rejects batches larger than 100 embeddings', async () => {
    const executor = new FakeExecutor();
    const repository = new EmbeddingRepository(executor);

    const inputs = Array.from({ length: 101 }, () => FIRST);

    await expect(repository.insertMany(PROFILE, inputs)).rejects.toMatchObject({
      code: 'INVALID_EMBEDDING_BATCH',
    });

    expect(executor.calls).toHaveLength(0);
  });

  it('allows the maximum configured batch size', async () => {
    const executor = new FakeExecutor();
    const repository = new EmbeddingRepository(executor);

    const inputs = Array.from({ length: 100 }, () => FIRST);

    await repository.insertMany(PROFILE, inputs);

    expect(executor.calls).toHaveLength(1);
  });

  it('finds an embedding by chunk and profile', async () => {
    const executor = new FakeExecutor([createRow(FIRST_CHUNK_ID)]);

    const repository = new EmbeddingRepository(executor);

    const result = await repository.findByChunkAndProfile(FIRST_CHUNK_ID, PROFILE_ID);

    expect(result?.chunkId).toBe(FIRST_CHUNK_ID);
    expect(result?.profileId).toBe(PROFILE_ID);

    expect(executor.calls[0]?.values).toEqual([FIRST_CHUNK_ID, PROFILE_ID]);
  });

  it('returns null for a missing chunk embedding', async () => {
    const repository = new EmbeddingRepository(new FakeExecutor());

    await expect(repository.findByChunkAndProfile(FIRST_CHUNK_ID, PROFILE_ID)).resolves.toBeNull();
  });

  it('finds document embeddings in chunk order', async () => {
    const executor = new FakeExecutor([createRow(FIRST_CHUNK_ID), createRow(SECOND_CHUNK_ID)]);

    const repository = new EmbeddingRepository(executor);

    const result = await repository.findByDocumentAndProfile(DOCUMENT_ID, PROFILE_ID);

    expect(result.map((embedding) => embedding.chunkId)).toEqual([FIRST_CHUNK_ID, SECOND_CHUNK_ID]);

    expect(executor.calls[0]?.statement).toContain('ORDER BY c.chunk_index ASC');

    expect(executor.calls[0]?.values).toEqual([DOCUMENT_ID, PROFILE_ID]);
  });

  it('returns an empty array when document embeddings are missing', async () => {
    const repository = new EmbeddingRepository(new FakeExecutor());

    await expect(repository.findByDocumentAndProfile(DOCUMENT_ID, PROFILE_ID)).resolves.toEqual([]);
  });
});
