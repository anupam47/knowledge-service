import { describe, expect, it, vi } from 'vitest';

import type { EmbeddingProvider } from '../../src/integrations/embeddings/embedding.provider.js';

import type { PostgresQueryExecutor } from '../../src/integrations/postgres/postgres.transaction.js';

import * as chunkBuilder from '../../src/modules/knowledge/chunks/document-chunk.builder.js';

import { ChunkRepository } from '../../src/modules/knowledge/chunks/chunk.repository.js';

import type { DocumentChunk } from '../../src/modules/knowledge/chunks/chunk.types.js';

import { DocumentRepository } from '../../src/modules/knowledge/documents/document.repository.js';

import type { KnowledgeDocument } from '../../src/modules/knowledge/documents/document.types.js';

import { SourceRepository } from '../../src/modules/knowledge/sources/source.repository.js';

import type { KnowledgeSource } from '../../src/modules/knowledge/sources/source.types.js';

import { DocumentEmbeddingService } from '../../src/modules/knowledge/embeddings/document-embedding.service.js';

import { EmbeddingProfileRepository } from '../../src/modules/knowledge/embeddings/embedding-profile.repository.js';

import { EmbeddingRepository } from '../../src/modules/knowledge/embeddings/embedding.repository.js';

import type { EmbeddingProfile } from '../../src/modules/knowledge/embeddings/embedding.types.js';

import type { StoredChunkEmbedding } from '../../src/modules/knowledge/embeddings/chunk-embedding.types.js';

const documentId = '10000000-0000-4000-8000-000000000001';

const sourceId = '10000000-0000-4000-8000-000000000002';

const profileId = '10000000-0000-4000-8000-000000000003';

const timestamp = new Date('2026-01-01T10:00:00.000Z');

function createHarness(batchSize = 2) {
  const source: KnowledgeSource = {
    id: sourceId,
    sourceSystem: 'taans',
    entityType: 'product',
    externalId: 'a'.repeat(24),
    status: 'active',
    sourceUpdatedAt: timestamp,
    lastSyncedAt: timestamp,
    createdAt: timestamp,
    updatedAt: timestamp,
  };

  const document: KnowledgeDocument = {
    id: documentId,
    sourceId,
    revision: 1,
    title: 'Cotton T-shirt',
    content: 'Product: Cotton T-shirt',
    contentHash: 'b'.repeat(64),
    sourceUpdatedAt: timestamp,
    metadata: {},
    isCurrent: false,
    createdAt: timestamp,
    updatedAt: timestamp,
  };

  const expectedChunks = [
    {
      chunkIndex: 0,
      content: 'Cotton fabric',
      contentHash: 'c'.repeat(64),
      tokenCount: null,
      metadata: {},
    },
    {
      chunkIndex: 1,
      content: 'Suitable for summer',
      contentHash: 'd'.repeat(64),
      tokenCount: null,
      metadata: {},
    },
  ];

  const chunks: DocumentChunk[] = expectedChunks.map((chunk, index) => ({
    ...chunk,
    id: `20000000-0000-4000-8000-00000000000${index + 1}`,
    documentId,
    createdAt: timestamp,
  }));

  const profile: EmbeddingProfile = {
    id: profileId,
    provider: 'test-provider',
    model: 'test-model',
    dimensions: 3,
    configurationVersion: 1,
    configuration: {},
    createdAt: timestamp,
  };

  let activeDocument = document;

  const stored: StoredChunkEmbedding[] = [];

  const executor: PostgresQueryExecutor = {
    query: () => Promise.reject(new Error('Unexpected SQL invocation')),
  };

  let transactionOpen = false;

  const database = {
    async withTransaction<T>(work: (transaction: PostgresQueryExecutor) => Promise<T>): Promise<T> {
      transactionOpen = true;

      try {
        return await work(executor);
      } finally {
        transactionOpen = false;
      }
    },
  };

  const findSource = vi
    .spyOn(SourceRepository.prototype, 'findByIdForUpdate')
    .mockResolvedValue(source);

  const findDocument = vi
    .spyOn(DocumentRepository.prototype, 'findById')
    .mockImplementation(() => Promise.resolve(activeDocument));

  vi.spyOn(DocumentRepository.prototype, 'findByIdForUpdate').mockImplementation(() =>
    Promise.resolve(activeDocument),
  );

  const findLatest = vi
    .spyOn(DocumentRepository.prototype, 'findLatestBySourceId')
    .mockImplementation(() => Promise.resolve(activeDocument));

  const findChunks = vi
    .spyOn(ChunkRepository.prototype, 'findByDocumentId')
    .mockResolvedValue(chunks);

  vi.spyOn(chunkBuilder, 'buildDocumentChunks').mockReturnValue(expectedChunks);

  vi.spyOn(EmbeddingProfileRepository.prototype, 'getOrCreate').mockResolvedValue(profile);

  vi.spyOn(EmbeddingRepository.prototype, 'findByDocumentAndProfile').mockImplementation(() =>
    Promise.resolve([...stored]),
  );

  const insertMany = vi
    .spyOn(EmbeddingRepository.prototype, 'insertMany')
    .mockImplementation((_profile, inputs) => {
      const rows = inputs.map((input) => ({
        chunkId: input.chunkId,
        profileId,
        dimensions: profile.dimensions,
        createdAt: timestamp,
      }));

      stored.push(...rows);

      return Promise.resolve(rows);
    });

  const deactivateCurrent = vi
    .spyOn(DocumentRepository.prototype, 'deactivateCurrent')
    .mockResolvedValue(1);

  const activateRevision = vi
    .spyOn(DocumentRepository.prototype, 'activateRevision')
    .mockImplementation(() => {
      activeDocument = {
        ...activeDocument,
        isCurrent: true,
      };

      return Promise.resolve(activeDocument);
    });

  const embedBatch = vi.fn<EmbeddingProvider['embedBatch']>();

  embedBatch.mockImplementation((inputs) => {
    expect(transactionOpen).toBe(false);

    return Promise.resolve(
      inputs.map(() => ({
        vector: [1, 0, 0],
        inputTokenCount: 5,
      })),
    );
  });

  const provider: EmbeddingProvider = {
    profile,
    embedBatch,
  };

  const service = new DocumentEmbeddingService(database, provider, batchSize);

  return {
    service,
    database,
    provider,
    source,
    document,
    chunks,
    stored,
    findSource,
    findDocument,
    findLatest,
    findChunks,
    insertMany,
    embedBatch,
    activateRevision,
    deactivateCurrent,
  };
}

describe('Document embedding persistence', () => {
  it('persists embeddings and activates a complete document', async () => {
    const harness = createHarness();

    const result = await harness.service.indexDocument(documentId);

    expect(result).toEqual({
      documentId,
      sourceId,
      revision: 1,
      profileId,
      chunkCount: 2,
      insertedCount: 2,
      reusedCount: 0,
      newlyActivated: true,
      outcome: 'indexed',
    });

    expect(harness.stored).toHaveLength(2);

    expect(harness.deactivateCurrent).toHaveBeenCalledWith(sourceId);

    expect(harness.activateRevision).toHaveBeenCalledWith(sourceId, documentId);
  });

  it('reuses stored embeddings on repeated indexing', async () => {
    const harness = createHarness();

    await harness.service.indexDocument(documentId);

    const result = await harness.service.indexDocument(documentId);

    expect(result.outcome).toBe('unchanged');
    expect(result.insertedCount).toBe(0);
    expect(result.reusedCount).toBe(2);
    expect(result.newlyActivated).toBe(false);

    expect(harness.embedBatch).toHaveBeenCalledTimes(1);

    expect(harness.stored).toHaveLength(2);
  });

  it('processes missing chunks in bounded batches', async () => {
    const harness = createHarness(1);

    await harness.service.indexDocument(documentId);

    expect(harness.embedBatch).toHaveBeenCalledTimes(2);

    expect(harness.insertMany).toHaveBeenCalledTimes(2);
  });

  it('resumes indexing after a failed later batch', async () => {
    const harness = createHarness(1);

    harness.embedBatch
      .mockResolvedValueOnce([
        {
          vector: [1, 0, 0],
          inputTokenCount: 5,
        },
      ])
      .mockRejectedValueOnce(new Error('Temporary provider failure'));

    await expect(harness.service.indexDocument(documentId)).rejects.toThrow(
      'Temporary provider failure',
    );

    expect(harness.stored).toHaveLength(1);

    expect(harness.activateRevision).not.toHaveBeenCalled();

    const result = await harness.service.indexDocument(documentId);

    expect(result.insertedCount).toBe(1);
    expect(result.reusedCount).toBe(1);
    expect(result.newlyActivated).toBe(true);

    expect(harness.stored).toHaveLength(2);
  });

  it('rejects invalid document identifiers', async () => {
    const harness = createHarness();

    await expect(harness.service.indexDocument('invalid')).rejects.toMatchObject({
      code: 'EMBEDDING_DOCUMENT_INVALID',
    });

    expect(harness.embedBatch).not.toHaveBeenCalled();
  });

  it('rejects missing documents', async () => {
    const harness = createHarness();

    harness.findDocument.mockResolvedValue(null);

    await expect(harness.service.indexDocument(documentId)).rejects.toMatchObject({
      code: 'EMBEDDING_DOCUMENT_NOT_FOUND',
    });
  });

  it('rejects inactive sources', async () => {
    const harness = createHarness();

    harness.findSource.mockResolvedValue({
      ...harness.source,
      status: 'inactive',
    });

    await expect(harness.service.indexDocument(documentId)).rejects.toMatchObject({
      code: 'EMBEDDING_DOCUMENT_STATE_CONFLICT',
    });

    expect(harness.embedBatch).not.toHaveBeenCalled();
  });

  it('rejects superseded documents', async () => {
    const harness = createHarness();

    harness.findLatest.mockResolvedValue({
      ...harness.document,
      id: '10000000-0000-4000-8000-000000000004',
      revision: 2,
    });

    await expect(harness.service.indexDocument(documentId)).rejects.toMatchObject({
      code: 'EMBEDDING_DOCUMENT_STATE_CONFLICT',
    });

    expect(harness.embedBatch).not.toHaveBeenCalled();
  });

  it('rejects missing chunks before embedding', async () => {
    const harness = createHarness();

    harness.findChunks.mockResolvedValue([]);

    await expect(harness.service.indexDocument(documentId)).rejects.toMatchObject({
      code: 'EMBEDDING_CHUNK_SET_CONFLICT',
    });

    expect(harness.embedBatch).not.toHaveBeenCalled();
  });

  it('rejects incomplete provider results', async () => {
    const harness = createHarness();

    harness.embedBatch.mockResolvedValueOnce([]);

    await expect(harness.service.indexDocument(documentId)).rejects.toMatchObject({
      code: 'EMBEDDING_PROVIDER_INVALID_RESPONSE',
    });

    expect(harness.insertMany).not.toHaveBeenCalled();
  });

  it('rejects incompatible vector dimensions', async () => {
    const harness = createHarness();

    harness.embedBatch.mockResolvedValueOnce([
      {
        vector: [1, 0],
        inputTokenCount: 5,
      },
      {
        vector: [1, 0],
        inputTokenCount: 5,
      },
    ]);

    await expect(harness.service.indexDocument(documentId)).rejects.toMatchObject({
      code: 'EMBEDDING_PROVIDER_INVALID_RESPONSE',
    });

    expect(harness.insertMany).not.toHaveBeenCalled();
  });

  it('rejects stale results after provider execution', async () => {
    const harness = createHarness();

    harness.embedBatch.mockImplementationOnce((inputs) => {
      harness.findLatest.mockResolvedValue({
        ...harness.document,
        id: '10000000-0000-4000-8000-000000000004',
        revision: 2,
      });

      return Promise.resolve(
        inputs.map(() => ({
          vector: [1, 0, 0],
          inputTokenCount: 5,
        })),
      );
    });

    await expect(harness.service.indexDocument(documentId)).rejects.toMatchObject({
      code: 'EMBEDDING_DOCUMENT_STATE_CONFLICT',
    });

    expect(harness.insertMany).not.toHaveBeenCalled();

    expect(harness.activateRevision).not.toHaveBeenCalled();
  });

  it('rejects incomplete database insertion', async () => {
    const harness = createHarness();

    harness.insertMany.mockResolvedValueOnce([]);

    await expect(harness.service.indexDocument(documentId)).rejects.toMatchObject({
      code: 'DATABASE_WRITE_FAILED',
    });

    expect(harness.activateRevision).not.toHaveBeenCalled();
  });

  it('rejects failed document activation', async () => {
    const harness = createHarness();

    harness.activateRevision.mockResolvedValueOnce(null);

    await expect(harness.service.indexDocument(documentId)).rejects.toMatchObject({
      code: 'DATABASE_WRITE_FAILED',
    });
  });

  it('rejects cancelled indexing before embedding', async () => {
    const harness = createHarness();

    const controller = new AbortController();

    controller.abort();

    await expect(
      harness.service.indexDocument(documentId, {
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({
      code: 'EMBEDDING_CANCELLED',
    });

    expect(harness.embedBatch).not.toHaveBeenCalled();
  });

  it.each([0, -1, 1.5, 17])('rejects invalid batch sizes', (batchSize) => {
    const harness = createHarness();

    expect(
      () => new DocumentEmbeddingService(harness.database, harness.provider, batchSize),
    ).toThrow('Invalid document embedding batch size');
  });
});
