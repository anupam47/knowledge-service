import { describe, expect, it, vi } from 'vitest';

import type { PostgresDatabase } from '../../src/integrations/postgres/postgres.database.js';

import type { PostgresQueryExecutor } from '../../src/integrations/postgres/postgres.transaction.js';

import { SourceRepository } from '../../src/modules/knowledge/sources/source.repository.js';

import type { KnowledgeSource } from '../../src/modules/knowledge/sources/source.types.js';

import { DocumentRepository } from '../../src/modules/knowledge/documents/document.repository.js';

import type { KnowledgeDocument } from '../../src/modules/knowledge/documents/document.types.js';

import { ChunkRepository } from '../../src/modules/knowledge/chunks/chunk.repository.js';

import { ChunkPersistenceService } from '../../src/modules/knowledge/chunks/chunk-persistence.service.js';

import { buildDocumentChunks } from '../../src/modules/knowledge/chunks/document-chunk.builder.js';

import { createDocumentContentHash } from '../../src/modules/knowledge/ingestion/document-hash.js';

const SOURCE_ID = '11111111-1111-4111-8111-111111111111';

const DOCUMENT_ID = '22222222-2222-4222-8222-222222222222';

const OTHER_ID = '33333333-3333-4333-8333-333333333333';

const EXTERNAL_ID = 'aaaaaaaaaaaaaaaaaaaaaaaa';

const TIMESTAMP = new Date('2026-01-01T00:00:00.000Z');

function createFixture() {
  const source: KnowledgeSource = {
    id: SOURCE_ID,

    sourceSystem: 'taans',

    entityType: 'product',

    externalId: EXTERNAL_ID,

    status: 'active',

    sourceUpdatedAt: TIMESTAMP,

    lastSyncedAt: TIMESTAMP,

    createdAt: TIMESTAMP,

    updatedAt: TIMESTAMP,
  };

  const input = {
    id: DOCUMENT_ID,

    sourceId: SOURCE_ID,

    revision: 1,

    title: 'Cotton Shirt',

    content:
      'Product: Cotton Shirt\n' + 'Description: Comfortable cotton fabric\n' + 'Material: Cotton',

    sourceUpdatedAt: TIMESTAMP,

    metadata: {
      sourceSystem: 'taans',

      entityType: 'product',

      externalId: EXTERNAL_ID,

      sourceRef: `taans:product:${EXTERNAL_ID}`,

      normalizerVersion: 1,

      categoryId: null,
    },

    isCurrent: false,

    createdAt: TIMESTAMP,

    updatedAt: TIMESTAMP,
  };

  const document: KnowledgeDocument = {
    ...input,

    contentHash: createDocumentContentHash(input),
  };

  const expected = buildDocumentChunks(document, source);

  const stored = expected.map((chunk, index) => ({
    ...chunk,

    id: `chunk-${index}`,

    documentId: DOCUMENT_ID,

    createdAt: TIMESTAMP,
  }));

  const executor: PostgresQueryExecutor = {
    query: () => Promise.reject(new Error('Unexpected query')),
  };

  let transactionCount = 0;

  const database: Pick<PostgresDatabase, 'withTransaction'> = {
    withTransaction: (work) => {
      transactionCount += 1;

      return work(executor);
    },
  };

  const findDocument = vi
    .spyOn(DocumentRepository.prototype, 'findById')
    .mockResolvedValue(document);

  const lockSource = vi
    .spyOn(SourceRepository.prototype, 'findByIdForUpdate')
    .mockResolvedValue(source);

  const lockDocument = vi
    .spyOn(DocumentRepository.prototype, 'findByIdForUpdate')
    .mockResolvedValue(document);

  const findLatest = vi
    .spyOn(DocumentRepository.prototype, 'findLatestBySourceId')
    .mockResolvedValue(document);

  const findChunks = vi.spyOn(ChunkRepository.prototype, 'findByDocumentId').mockResolvedValue([]);

  const insertMany = vi
    .spyOn(ChunkRepository.prototype, 'insertMany')
    .mockImplementation((documentId, inputs) =>
      Promise.resolve(
        inputs.map((chunk, index) => ({
          ...chunk,

          id: `chunk-${index}`,

          documentId,

          createdAt: TIMESTAMP,
        })),
      ),
    );

  return {
    service: new ChunkPersistenceService(database),

    source,

    document,

    expected,

    stored,

    findDocument,

    lockSource,

    lockDocument,

    findLatest,

    findChunks,

    insertMany,

    getTransactionCount: () => transactionCount,
  };
}

describe('Chunk persistence service', () => {
  it('persists ordered chunks within one transaction using consistent lock ordering', async () => {
    const fixture = createFixture();

    const result = await fixture.service.persist(DOCUMENT_ID);

    expect(result.outcome).toBe('created');

    expect(result.chunkCount).toBe(fixture.expected.length);

    expect(fixture.getTransactionCount()).toBe(1);

    expect(fixture.lockSource).toHaveBeenCalledWith(SOURCE_ID);

    expect(fixture.lockDocument).toHaveBeenCalledWith(DOCUMENT_ID);

    expect(fixture.lockSource.mock.invocationCallOrder[0]).toBeLessThan(
      fixture.lockDocument.mock.invocationCallOrder[0] ?? 0,
    );

    expect(fixture.insertMany).toHaveBeenCalledWith(DOCUMENT_ID, fixture.expected);
  });

  it('reuses an identical persisted chunk set', async () => {
    const fixture = createFixture();

    fixture.findChunks.mockResolvedValue(fixture.stored);

    const result = await fixture.service.persist(DOCUMENT_ID);

    expect(result.outcome).toBe('unchanged');

    expect(result.chunks).toEqual(fixture.stored);

    expect(fixture.insertMany).not.toHaveBeenCalled();
  });

  it('rejects conflicting existing chunk content', async () => {
    const fixture = createFixture();

    fixture.findChunks.mockResolvedValue(
      fixture.stored.map((chunk) => ({
        ...chunk,

        content: 'Conflicting content',
      })),
    );

    await expect(fixture.service.persist(DOCUMENT_ID)).rejects.toMatchObject({
      code: 'CHUNK_SET_CONFLICT',
    });

    expect(fixture.insertMany).not.toHaveBeenCalled();
  });

  it('rejects conflicting chunking configurations', async () => {
    const fixture = createFixture();

    fixture.findChunks.mockResolvedValue(fixture.stored);

    await expect(
      fixture.service.persist(DOCUMENT_ID, {
        chunking: {
          strategy: 'fixed',

          maxChunkBytes: 32,
        },
      }),
    ).rejects.toMatchObject({
      code: 'CHUNK_SET_CONFLICT',
    });

    expect(fixture.insertMany).not.toHaveBeenCalled();
  });

  it('rejects incomplete database insertion results', async () => {
    const fixture = createFixture();

    fixture.insertMany.mockResolvedValue([]);

    await expect(fixture.service.persist(DOCUMENT_ID)).rejects.toMatchObject({
      code: 'DATABASE_WRITE_FAILED',
    });
  });

  it('rejects malformed document identifiers before opening a transaction', async () => {
    const fixture = createFixture();

    await expect(fixture.service.persist('invalid')).rejects.toMatchObject({
      code: 'CHUNK_DOCUMENT_INVALID',
    });

    expect(fixture.getTransactionCount()).toBe(0);
  });

  it('rejects an unknown document', async () => {
    const fixture = createFixture();

    fixture.findDocument.mockResolvedValue(null);

    await expect(fixture.service.persist(DOCUMENT_ID)).rejects.toMatchObject({
      code: 'CHUNK_DOCUMENT_NOT_FOUND',
    });

    expect(fixture.lockSource).not.toHaveBeenCalled();
  });

  it('rejects a missing source', async () => {
    const fixture = createFixture();

    fixture.lockSource.mockResolvedValue(null);

    await expect(fixture.service.persist(DOCUMENT_ID)).rejects.toMatchObject({
      code: 'CHUNK_SOURCE_UNAVAILABLE',
    });
  });

  it('rejects an inactive source', async () => {
    const fixture = createFixture();

    fixture.lockSource.mockResolvedValue({
      ...fixture.source,

      status: 'inactive',
    });

    await expect(fixture.service.persist(DOCUMENT_ID)).rejects.toMatchObject({
      code: 'CHUNK_SOURCE_UNAVAILABLE',
    });
  });

  it('rejects a document removed before its row lock', async () => {
    const fixture = createFixture();

    fixture.lockDocument.mockResolvedValue(null);

    await expect(fixture.service.persist(DOCUMENT_ID)).rejects.toMatchObject({
      code: 'CHUNK_DOCUMENT_NOT_FOUND',
    });
  });

  it('rejects a document with a changed source identity', async () => {
    const fixture = createFixture();

    fixture.lockDocument.mockResolvedValue({
      ...fixture.document,

      sourceId: OTHER_ID,
    });

    await expect(fixture.service.persist(DOCUMENT_ID)).rejects.toMatchObject({
      code: 'CHUNK_DOCUMENT_STATE_CONFLICT',
    });
  });

  it('rejects modifications to current documents', async () => {
    const fixture = createFixture();

    fixture.lockDocument.mockResolvedValue({
      ...fixture.document,

      isCurrent: true,
    });

    await expect(fixture.service.persist(DOCUMENT_ID)).rejects.toMatchObject({
      code: 'CHUNK_DOCUMENT_STATE_CONFLICT',
    });

    expect(fixture.insertMany).not.toHaveBeenCalled();
  });

  it('rejects chunk persistence for historical revisions', async () => {
    const fixture = createFixture();

    fixture.findLatest.mockResolvedValue({
      ...fixture.document,

      id: OTHER_ID,

      revision: 2,
    });

    await expect(fixture.service.persist(DOCUMENT_ID)).rejects.toMatchObject({
      code: 'CHUNK_DOCUMENT_STATE_CONFLICT',
    });

    expect(fixture.insertMany).not.toHaveBeenCalled();
  });

  it('propagates unexpected database insertion failures', async () => {
    const fixture = createFixture();

    const error = new Error('Injected database failure');

    fixture.insertMany.mockRejectedValue(error);

    await expect(fixture.service.persist(DOCUMENT_ID)).rejects.toBe(error);
  });
});
