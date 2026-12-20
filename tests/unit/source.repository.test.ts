import type { QueryResult, QueryResultRow } from 'pg';
import { describe, expect, it } from 'vitest';

import type { PostgresQueryExecutor } from '../../src/integrations/postgres/postgres.transaction.js';

import { SourceRepository } from '../../src/modules/knowledge/sources/source.repository.js';

import type {
  SourceIdentity,
  SourceUpsertInput,
} from '../../src/modules/knowledge/sources/source.types.js';

class FakeExecutor implements PostgresQueryExecutor {
  readonly calls: {
    statement: string;
    values: readonly unknown[];
  }[] = [];

  constructor(private readonly rows: Record<string, unknown>[] = []) {}

  query<Row extends QueryResultRow>(
    statement: string,
    values: readonly unknown[] = [],
  ): Promise<QueryResult<Row>> {
    this.calls.push({ statement, values: [...values] });

    return Promise.resolve({
      command: 'SELECT',
      rowCount: this.rows.length,
      oid: 0,
      rows: this.rows as Row[],
      fields: [],
    });
  }
}

const identity: SourceIdentity = {
  sourceSystem: 'taans',
  entityType: 'product',
  externalId: '507f1f77bcf86cd799439011',
};

const timestamp = new Date('2026-01-01T10:00:00.000Z');

const input: SourceUpsertInput = {
  ...identity,
  status: 'active',
  sourceUpdatedAt: timestamp,
};

const row = {
  id: '550e8400-e29b-41d4-a716-446655440000',
  source_system: identity.sourceSystem,
  entity_type: identity.entityType,
  external_id: identity.externalId,
  status: 'active',
  source_updated_at: timestamp,
  last_synced_at: timestamp,
  created_at: timestamp,
  updated_at: timestamp,
};

describe('Source repository', () => {
  it('upserts and maps a knowledge source', async () => {
    const executor = new FakeExecutor([row]);
    const repository = new SourceRepository(executor);

    await expect(repository.upsert(input)).resolves.toEqual({
      id: row.id,
      ...identity,
      status: 'active',
      sourceUpdatedAt: timestamp,
      lastSyncedAt: timestamp,
      createdAt: timestamp,
      updatedAt: timestamp,
    });

    expect(executor.calls[0]?.statement).toContain('ON CONFLICT');

    expect(executor.calls[0]?.values).toEqual([
      'taans',
      'product',
      identity.externalId,
      'active',
      timestamp,
    ]);
  });

  it('returns null when an upsert is rejected by the update condition', async () => {
    const repository = new SourceRepository(new FakeExecutor());

    await expect(repository.upsert(input)).resolves.toBeNull();
  });

  it('supports missing source timestamps', async () => {
    const executor = new FakeExecutor([
      {
        ...row,
        source_updated_at: null,
      },
    ]);

    const repository = new SourceRepository(executor);

    const source = await repository.upsert({
      ...input,
      sourceUpdatedAt: null,
    });

    expect(source?.sourceUpdatedAt).toBeNull();

    expect(executor.calls[0]?.values).toEqual([
      'taans',
      'product',
      identity.externalId,
      'active',
      null,
    ]);
  });

  it('finds a source by external identity', async () => {
    const executor = new FakeExecutor([row]);
    const repository = new SourceRepository(executor);

    const source = await repository.findByIdentity(identity);

    expect(source?.id).toBe(row.id);

    expect(executor.calls[0]?.values).toEqual(['taans', 'product', identity.externalId]);
  });

  it('returns null for a missing external identity', async () => {
    const repository = new SourceRepository(new FakeExecutor());

    await expect(repository.findByIdentity(identity)).resolves.toBeNull();
  });

  it('finds a source by internal UUID', async () => {
    const executor = new FakeExecutor([row]);
    const repository = new SourceRepository(executor);

    const source = await repository.findById(row.id);

    expect(source?.externalId).toBe(identity.externalId);
    expect(executor.calls[0]?.values).toEqual([row.id]);
  });

  it('returns null for a missing internal UUID', async () => {
    const repository = new SourceRepository(new FakeExecutor());

    await expect(repository.findById(row.id)).resolves.toBeNull();
  });
});
