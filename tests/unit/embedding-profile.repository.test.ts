import type { QueryResult, QueryResultRow } from 'pg';

import { describe, expect, it } from 'vitest';

import type { PostgresQueryExecutor } from '../../src/integrations/postgres/postgres.transaction.js';

import { EmbeddingProfileRepository } from '../../src/modules/knowledge/embeddings/embedding-profile.repository.js';

import type {
  CreateEmbeddingProfileInput,
  EmbeddingProfileRow,
} from '../../src/modules/knowledge/embeddings/embedding.types.js';

const PROFILE_ID = '30000000-0000-4000-8000-000000000001';

const CREATED_AT = new Date('2026-01-01T10:00:00.000Z');

const INPUT: CreateEmbeddingProfileInput = {
  provider: 'test-provider',
  model: 'test-embedding-model',
  dimensions: 768,
  configurationVersion: 1,
  configuration: {
    distanceMetric: 'cosine',
    normalized: false,
  },
};

const ROW: EmbeddingProfileRow = {
  id: PROFILE_ID,
  provider: INPUT.provider,
  model: INPUT.model,
  dimensions: INPUT.dimensions,
  configuration_version: INPUT.configurationVersion,
  configuration: INPUT.configuration,
  created_at: CREATED_AT,
};

class FakeExecutor implements PostgresQueryExecutor {
  readonly calls: {
    statement: string;
    values: readonly unknown[];
  }[] = [];

  constructor(private readonly rows: EmbeddingProfileRow[] = []) {}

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

describe('Embedding profile repository', () => {
  it('creates and maps an embedding profile', async () => {
    const executor = new FakeExecutor([ROW]);
    const repository = new EmbeddingProfileRepository(executor);

    await expect(repository.getOrCreate(INPUT)).resolves.toEqual({
      id: PROFILE_ID,
      ...INPUT,
      createdAt: CREATED_AT,
    });
  });

  it('uses a parameterized configuration-aware upsert', async () => {
    const executor = new FakeExecutor([ROW]);
    const repository = new EmbeddingProfileRepository(executor);

    await repository.getOrCreate(INPUT);

    expect(executor.calls).toHaveLength(1);

    expect(executor.calls[0]?.statement).toContain('ON CONFLICT');

    expect(executor.calls[0]?.statement).toContain(
      'WHERE existing.configuration = EXCLUDED.configuration',
    );

    expect(executor.calls[0]?.values).toEqual([
      INPUT.provider,
      INPUT.model,
      INPUT.dimensions,
      INPUT.configurationVersion,
      JSON.stringify(INPUT.configuration),
    ]);
  });

  it('rejects conflicting profile configuration', async () => {
    const repository = new EmbeddingProfileRepository(new FakeExecutor());

    await expect(repository.getOrCreate(INPUT)).rejects.toMatchObject({
      code: 'EMBEDDING_PROFILE_CONFLICT',
    });
  });

  it('finds an embedding profile by ID', async () => {
    const executor = new FakeExecutor([ROW]);
    const repository = new EmbeddingProfileRepository(executor);

    const result = await repository.findById(PROFILE_ID);

    expect(result?.id).toBe(PROFILE_ID);
    expect(executor.calls[0]?.values).toEqual([PROFILE_ID]);
  });

  it('returns null for a missing profile ID', async () => {
    const repository = new EmbeddingProfileRepository(new FakeExecutor());

    await expect(repository.findById(PROFILE_ID)).resolves.toBeNull();
  });

  it('finds an embedding profile by complete identity', async () => {
    const executor = new FakeExecutor([ROW]);
    const repository = new EmbeddingProfileRepository(executor);

    const result = await repository.findByIdentity(INPUT);

    expect(result?.id).toBe(PROFILE_ID);

    expect(executor.calls[0]?.values).toEqual([
      INPUT.provider,
      INPUT.model,
      INPUT.dimensions,
      INPUT.configurationVersion,
    ]);
  });

  it('returns null for an unknown profile identity', async () => {
    const repository = new EmbeddingProfileRepository(new FakeExecutor());

    await expect(repository.findByIdentity(INPUT)).resolves.toBeNull();
  });
});
