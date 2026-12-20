import type { QueryResult, QueryResultRow } from 'pg';
import { describe, expect, it } from 'vitest';

import type { PostgresQueryExecutor } from '../../src/integrations/postgres/postgres.transaction.js';

import { DocumentRepository } from '../../src/modules/knowledge/documents/document.repository.js';

import type { CreateDocumentRevisionInput } from '../../src/modules/knowledge/documents/document.types.js';

class FakeExecutor implements PostgresQueryExecutor {
  readonly calls: {
    statement: string;
    values: readonly unknown[];
  }[] = [];

  constructor(
    private readonly rows: Record<string, unknown>[] = [],
    private readonly rowCount: number | null = rows.length,
  ) {}

  query<Row extends QueryResultRow>(
    statement: string,
    values: readonly unknown[] = [],
  ): Promise<QueryResult<Row>> {
    this.calls.push({ statement, values: [...values] });

    return Promise.resolve({
      command: 'SELECT',
      rowCount: this.rowCount,
      oid: 0,
      rows: this.rows as Row[],
      fields: [],
    });
  }
}

const timestamp = new Date('2026-01-01T10:00:00Z');

const input: CreateDocumentRevisionInput = {
  sourceId: '550e8400-e29b-41d4-a716-446655440000',
  revision: 1,
  title: 'Cotton T-shirt',
  content: 'Cotton T-shirt for everyday wear.',
  contentHash: 'a'.repeat(64),
  sourceUpdatedAt: timestamp,
  metadata: {
    brand: 'Example',
    tags: ['cotton', 'clothing'],
  },
};

const row = {
  id: '550e8400-e29b-41d4-a716-446655440001',
  source_id: input.sourceId,
  revision: input.revision,
  title: input.title,
  content: input.content,
  content_hash: input.contentHash,
  source_updated_at: input.sourceUpdatedAt,
  metadata: input.metadata,
  is_current: false,
  created_at: timestamp,
  updated_at: timestamp,
};

describe('Document repository', () => {
  it('creates and maps a staged document revision', async () => {
    const executor = new FakeExecutor([row]);
    const repository = new DocumentRepository(executor);

    await expect(repository.insertDraft(input)).resolves.toEqual({
      ...input,
      id: row.id,
      isCurrent: false,
      createdAt: timestamp,
      updatedAt: timestamp,
    });

    expect(executor.calls[0]?.values).toEqual([
      input.sourceId,
      input.revision,
      input.title,
      input.content,
      input.contentHash,
      input.sourceUpdatedAt,
      JSON.stringify(input.metadata),
    ]);

    expect(executor.calls[0]?.statement).toContain('FALSE');
  });

  it('rejects an insert that returns no document', async () => {
    const repository = new DocumentRepository(new FakeExecutor());

    await expect(repository.insertDraft(input)).rejects.toThrow(
      'Document revision could not be created',
    );
  });

  it('finds a document by ID', async () => {
    const executor = new FakeExecutor([row]);
    const repository = new DocumentRepository(executor);

    expect((await repository.findById(row.id))?.id).toBe(row.id);

    expect(executor.calls[0]?.values).toEqual([row.id]);
  });

  it('returns null for a missing document', async () => {
    const repository = new DocumentRepository(new FakeExecutor());

    await expect(repository.findById(row.id)).resolves.toBeNull();
  });

  it('finds the current document revision', async () => {
    const executor = new FakeExecutor([{ ...row, is_current: true }]);

    const repository = new DocumentRepository(executor);

    const result = await repository.findCurrentBySourceId(input.sourceId);

    expect(result?.isCurrent).toBe(true);
    expect(executor.calls[0]?.values).toEqual([input.sourceId]);
  });

  it('returns null when no current document exists', async () => {
    const repository = new DocumentRepository(new FakeExecutor());

    await expect(repository.findCurrentBySourceId(input.sourceId)).resolves.toBeNull();
  });

  it('finds the latest document revision', async () => {
    const executor = new FakeExecutor([{ ...row, revision: 3 }]);

    const repository = new DocumentRepository(executor);

    const result = await repository.findLatestBySourceId(input.sourceId);

    expect(result?.revision).toBe(3);

    expect(executor.calls[0]?.statement).toContain('ORDER BY revision DESC');
  });

  it('returns null when no revisions exist', async () => {
    const repository = new DocumentRepository(new FakeExecutor());

    await expect(repository.findLatestBySourceId(input.sourceId)).resolves.toBeNull();
  });

  it('finds unchanged current content by hash', async () => {
    const executor = new FakeExecutor([{ ...row, is_current: true }]);

    const repository = new DocumentRepository(executor);

    const result = await repository.findCurrentMatchingHash(input.sourceId, input.contentHash);

    expect(result?.contentHash).toBe(input.contentHash);

    expect(executor.calls[0]?.values).toEqual([input.sourceId, input.contentHash]);
  });

  it('returns null when the current content hash differs', async () => {
    const repository = new DocumentRepository(new FakeExecutor());

    await expect(
      repository.findCurrentMatchingHash(input.sourceId, 'b'.repeat(64)),
    ).resolves.toBeNull();
  });

  it('deactivates the current revision', async () => {
    const executor = new FakeExecutor([], 1);
    const repository = new DocumentRepository(executor);

    await expect(repository.deactivateCurrent(input.sourceId)).resolves.toBe(1);

    expect(executor.calls[0]?.values).toEqual([input.sourceId]);
  });

  it('handles a null affected-row count', async () => {
    const repository = new DocumentRepository(new FakeExecutor([], null));

    await expect(repository.deactivateCurrent(input.sourceId)).resolves.toBe(0);
  });

  it('activates a selected document revision', async () => {
    const executor = new FakeExecutor([{ ...row, is_current: true }]);

    const repository = new DocumentRepository(executor);

    const result = await repository.activateRevision(input.sourceId, row.id);

    expect(result?.isCurrent).toBe(true);

    expect(executor.calls[0]?.values).toEqual([row.id, input.sourceId]);
  });

  it('returns null when the selected revision does not exist', async () => {
    const repository = new DocumentRepository(new FakeExecutor());

    await expect(repository.activateRevision(input.sourceId, row.id)).resolves.toBeNull();
  });
});
