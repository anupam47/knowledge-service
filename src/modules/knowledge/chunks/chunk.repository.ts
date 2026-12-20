import type { PostgresQueryExecutor } from '../../../integrations/postgres/postgres.transaction.js';
import { AppError } from '../../../shared/errors/app-error.js';

import { toDocumentChunk } from './chunk.mapper.js';

import type { ChunkRow, CreateDocumentChunkInput, DocumentChunk } from './chunk.types.js';

const MAX_CHUNK_BATCH_SIZE = 500;

const CHUNK_COLUMNS = `
  id,
  document_id,
  chunk_index,
  content,
  content_hash,
  token_count,
  metadata,
  created_at
`;

export class ChunkRepository {
  constructor(private readonly executor: PostgresQueryExecutor) {}

  async insertMany(
    documentId: string,
    inputs: readonly CreateDocumentChunkInput[],
  ): Promise<DocumentChunk[]> {
    if (inputs.length === 0) {
      return [];
    }

    if (inputs.length > MAX_CHUNK_BATCH_SIZE) {
      throw new AppError(
        'INVALID_CHUNK_BATCH',
        400,
        'Chunk batch exceeds the maximum supported size',
      );
    }

    const payload = inputs.map((input) => ({
      chunk_index: input.chunkIndex,
      content: input.content,
      content_hash: input.contentHash,
      token_count: input.tokenCount,
      metadata: input.metadata,
    }));

    const result = await this.executor.query<ChunkRow>(
      `
        WITH inserted AS (
          INSERT INTO knowledge.document_chunks (
            document_id,
            chunk_index,
            content,
            content_hash,
            token_count,
            metadata
          )
          SELECT
            $1::uuid,
            chunk_input.chunk_index,
            chunk_input.content,
            chunk_input.content_hash,
            chunk_input.token_count,
            chunk_input.metadata
          FROM jsonb_to_recordset($2::jsonb) AS chunk_input (
            chunk_index INTEGER,
            content TEXT,
            content_hash TEXT,
            token_count INTEGER,
            metadata JSONB
          )
          RETURNING ${CHUNK_COLUMNS}
        )
        SELECT ${CHUNK_COLUMNS}
        FROM inserted
        ORDER BY chunk_index ASC
      `,
      [documentId, JSON.stringify(payload)],
    );

    return result.rows.map(toDocumentChunk);
  }

  async findById(id: string): Promise<DocumentChunk | null> {
    const result = await this.executor.query<ChunkRow>(
      `
        SELECT ${CHUNK_COLUMNS}
        FROM knowledge.document_chunks
        WHERE id = $1
      `,
      [id],
    );

    const row = result.rows[0];

    return row ? toDocumentChunk(row) : null;
  }

  async findByDocumentId(documentId: string): Promise<DocumentChunk[]> {
    const result = await this.executor.query<ChunkRow>(
      `
        SELECT ${CHUNK_COLUMNS}
        FROM knowledge.document_chunks
        WHERE document_id = $1
        ORDER BY chunk_index ASC
      `,
      [documentId],
    );

    return result.rows.map(toDocumentChunk);
  }
}
