import { isDeepStrictEqual } from 'node:util';

import type { EmbeddingProvider } from '../../../integrations/embeddings/embedding.provider.js';

import type { PostgresDatabase } from '../../../integrations/postgres/postgres.database.js';

import type { PostgresQueryExecutor } from '../../../integrations/postgres/postgres.transaction.js';

import { AppError } from '../../../shared/errors/app-error.js';

import { ChunkRepository } from '../chunks/chunk.repository.js';

import type { DocumentChunk } from '../chunks/chunk.types.js';

import { matchesChunkSet } from '../chunks/chunk-persistence.service.js';

import {
  buildDocumentChunks,
  type BuildDocumentChunksOptions,
} from '../chunks/document-chunk.builder.js';

import { DocumentRepository } from '../documents/document.repository.js';

import type { KnowledgeDocument } from '../documents/document.types.js';

import { SourceRepository } from '../sources/source.repository.js';

import { EmbeddingProfileRepository } from './embedding-profile.repository.js';

import { EmbeddingRepository } from './embedding.repository.js';

import type { EmbeddingProfile } from './embedding.types.js';

import type { CreateChunkEmbeddingInput, StoredChunkEmbedding } from './chunk-embedding.types.js';

import { serializeVector } from './vector.codec.js';

type EmbeddingDatabase = Pick<PostgresDatabase, 'withTransaction'>;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

interface LockedDocument {
  document: KnowledgeDocument;
  chunks: DocumentChunk[];
}

export interface IndexDocumentOptions {
  chunkOptions?: BuildDocumentChunksOptions;
  signal?: AbortSignal;
}

export interface DocumentEmbeddingResult {
  documentId: string;
  sourceId: string;
  revision: number;
  profileId: string;
  chunkCount: number;
  insertedCount: number;
  reusedCount: number;
  newlyActivated: boolean;
  outcome: 'indexed' | 'unchanged';
}

function stateConflict(): AppError {
  return new AppError(
    'EMBEDDING_DOCUMENT_STATE_CONFLICT',
    409,
    'Embedding requires the latest active source revision',
  );
}

function chunkConflict(): AppError {
  return new AppError(
    'EMBEDDING_CHUNK_SET_CONFLICT',
    409,
    'Document chunks are missing or inconsistent',
  );
}

function writeFailed(): AppError {
  return new AppError(
    'DATABASE_WRITE_FAILED',
    500,
    'Embedding persistence returned inconsistent records',
  );
}

function assertNotCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new AppError('EMBEDDING_CANCELLED', 503, 'Embedding operation was cancelled');
  }
}

function validateStoredEmbeddings(
  rows: readonly StoredChunkEmbedding[],
  profile: EmbeddingProfile,
  expectedChunkIds: ReadonlySet<string>,
): Set<string> {
  const storedIds = new Set<string>();

  for (const row of rows) {
    if (
      row.profileId !== profile.id ||
      row.dimensions !== profile.dimensions ||
      !expectedChunkIds.has(row.chunkId) ||
      storedIds.has(row.chunkId)
    ) {
      throw writeFailed();
    }

    storedIds.add(row.chunkId);
  }

  return storedIds;
}

export class DocumentEmbeddingService {
  constructor(
    private readonly database: EmbeddingDatabase,
    private readonly provider: EmbeddingProvider,
    private readonly batchSize: number = 8,
  ) {
    if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 16) {
      throw new RangeError('Invalid document embedding batch size');
    }
  }

  private async loadLockedDocument(
    transaction: PostgresQueryExecutor,
    documentId: string,
    options: BuildDocumentChunksOptions,
  ): Promise<LockedDocument> {
    const sources = new SourceRepository(transaction);

    const documents = new DocumentRepository(transaction);

    const chunks = new ChunkRepository(transaction);

    const initial = await documents.findById(documentId);

    if (initial === null) {
      throw new AppError('EMBEDDING_DOCUMENT_NOT_FOUND', 404, 'Knowledge document not found');
    }

    // Preserve the existing source-first lock order.
    const source = await sources.findByIdForUpdate(initial.sourceId);

    if (source === null || source.id !== initial.sourceId || source.status !== 'active') {
      throw stateConflict();
    }

    const document = await documents.findByIdForUpdate(initial.id);

    if (document === null || document.sourceId !== source.id) {
      throw stateConflict();
    }

    const latest = await documents.findLatestBySourceId(source.id);

    if (latest?.id !== document.id) {
      throw stateConflict();
    }

    const existingChunks = await chunks.findByDocumentId(document.id);

    const expectedChunks = buildDocumentChunks(document, source, options);

    if (
      existingChunks.length === 0 ||
      !matchesChunkSet(document.id, existingChunks, expectedChunks)
    ) {
      throw chunkConflict();
    }

    return {
      document,
      chunks: existingChunks,
    };
  }

  private assertUnchanged(initial: LockedDocument, current: LockedDocument): void {
    if (
      initial.document.id !== current.document.id ||
      initial.document.contentHash !== current.document.contentHash ||
      initial.document.revision !== current.document.revision ||
      !isDeepStrictEqual(initial.chunks, current.chunks)
    ) {
      throw stateConflict();
    }
  }

  async indexDocument(
    documentId: string,
    options: IndexDocumentOptions = {},
  ): Promise<DocumentEmbeddingResult> {
    if (!UUID_PATTERN.test(documentId)) {
      throw new AppError('EMBEDDING_DOCUMENT_INVALID', 400, 'Invalid document identifier');
    }

    const chunkOptions = options.chunkOptions ?? {};

    const signal = options.signal;

    assertNotCancelled(signal);

    // Capture the profile and validated chunk set
    // in a short database transaction.
    const prepared = await this.database.withTransaction(async (transaction) => {
      const state = await this.loadLockedDocument(transaction, documentId, chunkOptions);

      const profiles = new EmbeddingProfileRepository(transaction);

      const embeddings = new EmbeddingRepository(transaction);

      const profile = await profiles.getOrCreate(this.provider.profile);

      const chunkIds = new Set(state.chunks.map((chunk) => chunk.id));

      const existing = await embeddings.findByDocumentAndProfile(state.document.id, profile.id);

      const storedIds = validateStoredEmbeddings(existing, profile, chunkIds);

      return {
        state,
        profile,
        chunkIds,

        missing: state.chunks.filter((chunk) => !storedIds.has(chunk.id)),
      };
    });

    let insertedCount = 0;

    for (let offset = 0; offset < prepared.missing.length; offset += this.batchSize) {
      assertNotCancelled(signal);

      const batch = prepared.missing.slice(offset, offset + this.batchSize);

      // External provider calls must remain
      // outside database transactions.
      const generated = await this.provider.embedBatch(
        batch.map((chunk) => ({
          kind: 'document',
          title: prepared.state.document.title,
          content: chunk.content,
        })),
        signal,
      );

      assertNotCancelled(signal);

      if (generated.length !== batch.length) {
        throw new AppError(
          'EMBEDDING_PROVIDER_INVALID_RESPONSE',
          502,
          'Embedding provider returned an incomplete batch',
        );
      }

      const inputs: CreateChunkEmbeddingInput[] = batch.map((chunk, index) => {
        const result = generated[index];

        if (
          result === undefined ||
          !Number.isSafeInteger(result.inputTokenCount) ||
          result.inputTokenCount < 1
        ) {
          throw new AppError(
            'EMBEDDING_PROVIDER_INVALID_RESPONSE',
            502,
            'Embedding provider returned an invalid result',
          );
        }

        try {
          serializeVector(result.vector, prepared.profile.dimensions);
        } catch {
          throw new AppError(
            'EMBEDDING_PROVIDER_INVALID_RESPONSE',
            502,
            'Embedding provider returned an invalid vector',
          );
        }

        return {
          chunkId: chunk.id,
          vector: result.vector,
        };
      });

      const inserted = await this.database.withTransaction(async (transaction) => {
        const current = await this.loadLockedDocument(transaction, documentId, chunkOptions);

        this.assertUnchanged(prepared.state, current);

        assertNotCancelled(signal);

        const embeddings = new EmbeddingRepository(transaction);

        const existing = await embeddings.findByDocumentAndProfile(
          current.document.id,
          prepared.profile.id,
        );

        const storedIds = validateStoredEmbeddings(existing, prepared.profile, prepared.chunkIds);

        // A concurrent indexer may have completed
        // these embeddings while the API was running.
        const missing = inputs.filter((input) => !storedIds.has(input.chunkId));

        if (missing.length === 0) {
          return 0;
        }

        const rows = await embeddings.insertMany(prepared.profile, missing);

        const insertedIds = validateStoredEmbeddings(
          rows,
          prepared.profile,
          new Set(missing.map((input) => input.chunkId)),
        );

        if (insertedIds.size !== missing.length) {
          throw writeFailed();
        }

        return insertedIds.size;
      });

      insertedCount += inserted;
    }

    // Publication is a separate short transaction.
    // The previous revision remains current until
    // the entire selected embedding profile is complete.
    const newlyActivated = await this.database.withTransaction(async (transaction) => {
      const current = await this.loadLockedDocument(transaction, documentId, chunkOptions);

      this.assertUnchanged(prepared.state, current);

      assertNotCancelled(signal);

      const embeddings = new EmbeddingRepository(transaction);

      const existing = await embeddings.findByDocumentAndProfile(
        current.document.id,
        prepared.profile.id,
      );

      const storedIds = validateStoredEmbeddings(existing, prepared.profile, prepared.chunkIds);

      if (storedIds.size !== prepared.chunkIds.size) {
        throw new AppError(
          'EMBEDDING_DOCUMENT_INCOMPLETE',
          409,
          'Document embeddings are incomplete',
        );
      }

      if (current.document.isCurrent) {
        return false;
      }

      const documents = new DocumentRepository(transaction);

      await documents.deactivateCurrent(current.document.sourceId);

      const activated = await documents.activateRevision(
        current.document.sourceId,
        current.document.id,
      );

      if (activated?.id !== current.document.id || !activated.isCurrent) {
        throw writeFailed();
      }

      return true;
    });

    return {
      documentId: prepared.state.document.id,
      sourceId: prepared.state.document.sourceId,
      revision: prepared.state.document.revision,
      profileId: prepared.profile.id,
      chunkCount: prepared.state.chunks.length,
      insertedCount,
      reusedCount: prepared.state.chunks.length - insertedCount,
      newlyActivated,
      outcome: insertedCount > 0 || newlyActivated ? 'indexed' : 'unchanged',
    };
  }
}
