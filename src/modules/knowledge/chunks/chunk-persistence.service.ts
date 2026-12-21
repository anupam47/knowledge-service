import { isDeepStrictEqual } from 'node:util';

import type { PostgresDatabase } from '../../../integrations/postgres/postgres.database.js';

import { AppError } from '../../../shared/errors/app-error.js';

import { SourceRepository } from '../sources/source.repository.js';

import { DocumentRepository } from '../documents/document.repository.js';

import { ChunkRepository } from './chunk.repository.js';

import { buildDocumentChunks, type BuildDocumentChunksOptions } from './document-chunk.builder.js';

import type { CreateDocumentChunkInput, DocumentChunk } from './chunk.types.js';

type ChunkPersistenceDatabase = Pick<PostgresDatabase, 'withTransaction'>;

export type ChunkPersistenceOutcome = 'created' | 'unchanged';

export interface ChunkPersistenceResult {
  documentId: string;

  sourceId: string;

  revision: number;

  outcome: ChunkPersistenceOutcome;

  chunkCount: number;

  chunks: DocumentChunk[];
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export function matchesChunkSet(
  documentId: string,
  stored: readonly DocumentChunk[],
  expected: readonly CreateDocumentChunkInput[],
): boolean {
  if (stored.length !== expected.length) {
    return false;
  }

  return stored.every((chunk, index) => {
    const input = expected[index];

    return (
      input !== undefined &&
      chunk.documentId === documentId &&
      chunk.chunkIndex === input.chunkIndex &&
      chunk.content === input.content &&
      chunk.contentHash === input.contentHash &&
      chunk.tokenCount === input.tokenCount &&
      isDeepStrictEqual(chunk.metadata, input.metadata)
    );
  });
}

function documentNotFound(): AppError {
  return new AppError('CHUNK_DOCUMENT_NOT_FOUND', 404, 'Knowledge document not found');
}

function documentStateConflict(): AppError {
  return new AppError(
    'CHUNK_DOCUMENT_STATE_CONFLICT',
    409,
    'Chunk persistence requires the latest draft document',
  );
}

export class ChunkPersistenceService {
  constructor(private readonly database: ChunkPersistenceDatabase) {}

  async persist(
    documentId: string,
    options: BuildDocumentChunksOptions = {},
  ): Promise<ChunkPersistenceResult> {
    if (!UUID_PATTERN.test(documentId)) {
      throw new AppError('CHUNK_DOCUMENT_INVALID', 400, 'Invalid document identifier');
    }

    return this.database.withTransaction(async (transaction) => {
      const sources = new SourceRepository(transaction);

      const documents = new DocumentRepository(transaction);

      const chunks = new ChunkRepository(transaction);

      // Read the document only to establish
      // its source identity before locking.
      const initial = await documents.findById(documentId);

      if (initial === null) {
        throw documentNotFound();
      }

      // Lock source first to serialize against
      // catalogue ingestion and source changes.
      const source = await sources.findByIdForUpdate(initial.sourceId);

      if (source === null || source.id !== initial.sourceId || source.status !== 'active') {
        throw new AppError('CHUNK_SOURCE_UNAVAILABLE', 409, 'Knowledge source is unavailable');
      }

      // Re-read and lock the document after
      // acquiring the source lock.
      const document = await documents.findByIdForUpdate(initial.id);

      if (document === null) {
        throw documentNotFound();
      }

      if (document.sourceId !== source.id || document.isCurrent) {
        throw documentStateConflict();
      }

      const latest = await documents.findLatestBySourceId(source.id);

      if (latest?.id !== document.id) {
        throw documentStateConflict();
      }

      const expected = buildDocumentChunks(document, source, options);

      const existing = await chunks.findByDocumentId(document.id);

      if (existing.length > 0) {
        if (!matchesChunkSet(document.id, existing, expected)) {
          throw new AppError(
            'CHUNK_SET_CONFLICT',
            409,
            'Existing chunks differ from the requested chunking configuration',
          );
        }

        return {
          documentId: document.id,

          sourceId: source.id,

          revision: document.revision,

          outcome: 'unchanged',

          chunkCount: existing.length,

          chunks: existing,
        };
      }

      const inserted = await chunks.insertMany(document.id, expected);

      if (!matchesChunkSet(document.id, inserted, expected)) {
        throw new AppError(
          'DATABASE_WRITE_FAILED',
          500,
          'Chunk persistence returned inconsistent records',
        );
      }

      return {
        documentId: document.id,

        sourceId: source.id,

        revision: document.revision,

        outcome: 'created',

        chunkCount: inserted.length,

        chunks: inserted,
      };
    });
  }
}
