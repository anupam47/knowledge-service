import type { QueryResult, QueryResultRow } from 'pg';
import { describe, expect, it } from 'vitest';

import type { PostgresQueryExecutor } from '../../src/integrations/postgres/postgres.transaction.js';

import { ChunkRepository } from '../../src/modules/knowledge/chunks/chunk.repository.js';

import type {
  ChunkRow,
  CreateDocumentChunkInput,
} from '../../src/modules/knowledge/chunks/chunk.types.js';

const DOCUMENT_ID = '10000000-0000-4000-8000-000000000001';
const CHUNK_ID = '20000000-0000-4000-8000-000000000001';
const CREATED_AT = new Date('2026-01-01T10:00:00.000Z');

const INPUT: CreateDocumentChunkInput = {
  chunkIndex: 0,
  content: "Product's description",
  contentHash: 'a'.repeat(64),
  tokenCount: 10,
  metadata: {
    section: 'description',
    attributes: {
      material: 'cotton',
    },
  },
};

function createRow(index = 0): ChunkRow {
  return {
    id: CHUNK_ID,
    document_id: DOCUMENT_ID,
    chunk_index: index,
    content: INPUT.content,
    content_hash: INPUT.contentHash,
    token_count: INPUT.tokenCount,
    metadata: INPUT.metadata,
    created_at: CREATED_AT,
  };
}

class FakeExecutor implements PostgresQueryExecutor {
  readonly calls: {
    statement: string;
    values: readonly unknown[];
  }[] = [];

  constructor(private readonly rows: ChunkRow[] = []) {}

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

describe('Chunk repository', () => {
  it('inserts and maps a document chunk', async () => {
    const executor = new FakeExecutor([createRow()]);
    const repository = new ChunkRepository(executor);

    const result = await repository.insertMany(DOCUMENT_ID, [INPUT]);

    expect(result).toEqual([
      {
        id: CHUNK_ID,
        documentId: DOCUMENT_ID,
        ...INPUT,
        createdAt: CREATED_AT,
      },
    ]);

    expect(executor.calls).toHaveLength(1);
  });

  it('inserts multiple chunks in one parameterized statement', async () => {
    const executor = new FakeExecutor([createRow(0), createRow(1)]);
    const repository = new ChunkRepository(executor);

    const second = {
      ...INPUT,
      chunkIndex: 1,
      tokenCount: null,
    };

    await repository.insertMany(DOCUMENT_ID, [INPUT, second]);

    expect(executor.calls).toHaveLength(1);

    expect(executor.calls[0]?.statement).toContain('jsonb_to_recordset($2::jsonb)');

    expect(executor.calls[0]?.statement).toContain('ORDER BY chunk_index ASC');

    expect(executor.calls[0]?.statement).not.toContain(INPUT.content);

    expect(executor.calls[0]?.values).toEqual([
      DOCUMENT_ID,
      JSON.stringify([
        {
          chunk_index: INPUT.chunkIndex,
          content: INPUT.content,
          content_hash: INPUT.contentHash,
          token_count: INPUT.tokenCount,
          metadata: INPUT.metadata,
        },
        {
          chunk_index: second.chunkIndex,
          content: second.content,
          content_hash: second.contentHash,
          token_count: second.tokenCount,
          metadata: second.metadata,
        },
      ]),
    ]);
  });

  it('returns an empty result without querying for an empty batch', async () => {
    const executor = new FakeExecutor();
    const repository = new ChunkRepository(executor);

    await expect(repository.insertMany(DOCUMENT_ID, [])).resolves.toEqual([]);

    expect(executor.calls).toHaveLength(0);
  });

  it('rejects batches larger than 500 chunks', async () => {
    const executor = new FakeExecutor();
    const repository = new ChunkRepository(executor);

    const inputs = Array.from({ length: 501 }, (_, chunkIndex) => ({
      ...INPUT,
      chunkIndex,
    }));

    await expect(repository.insertMany(DOCUMENT_ID, inputs)).rejects.toMatchObject({
      code: 'INVALID_CHUNK_BATCH',
    });

    expect(executor.calls).toHaveLength(0);
  });

  it('allows the maximum configured batch size', async () => {
    const executor = new FakeExecutor();
    const repository = new ChunkRepository(executor);

    const inputs = Array.from({ length: 500 }, (_, chunkIndex) => ({
      ...INPUT,
      chunkIndex,
    }));

    await repository.insertMany(DOCUMENT_ID, inputs);

    expect(executor.calls).toHaveLength(1);
  });

  it('finds a chunk by ID', async () => {
    const executor = new FakeExecutor([createRow()]);
    const repository = new ChunkRepository(executor);

    const result = await repository.findById(CHUNK_ID);

    expect(result?.id).toBe(CHUNK_ID);
    expect(result?.documentId).toBe(DOCUMENT_ID);
    expect(executor.calls[0]?.values).toEqual([CHUNK_ID]);
  });

  it('returns null for a missing chunk', async () => {
    const repository = new ChunkRepository(new FakeExecutor());

    await expect(repository.findById(CHUNK_ID)).resolves.toBeNull();
  });

  it('finds document chunks in deterministic order', async () => {
    const executor = new FakeExecutor([createRow(0), createRow(1), createRow(2)]);

    const repository = new ChunkRepository(executor);

    const result = await repository.findByDocumentId(DOCUMENT_ID);

    expect(result.map((chunk) => chunk.chunkIndex)).toEqual([0, 1, 2]);

    expect(executor.calls[0]?.statement).toContain('ORDER BY chunk_index ASC');

    expect(executor.calls[0]?.values).toEqual([DOCUMENT_ID]);
  });

  it('returns an empty array for a document without chunks', async () => {
    const repository = new ChunkRepository(new FakeExecutor());

    await expect(repository.findByDocumentId(DOCUMENT_ID)).resolves.toEqual([]);
  });
});
