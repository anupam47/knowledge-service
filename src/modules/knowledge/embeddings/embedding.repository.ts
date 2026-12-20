import type { PostgresQueryExecutor } from '../../../integrations/postgres/postgres.transaction.js';
import { AppError } from '../../../shared/errors/app-error.js';

import { toStoredChunkEmbedding } from './chunk-embedding.mapper.js';
import { serializeVector } from './vector.codec.js';

import type {
  ChunkEmbeddingRow,
  CreateChunkEmbeddingInput,
  EmbeddingProfileReference,
  StoredChunkEmbedding,
} from './chunk-embedding.types.js';

const MAX_EMBEDDING_BATCH_SIZE = 100;

const EMBEDDING_COLUMNS = `
  e.chunk_id,
  e.profile_id,
  e.dimensions,
  e.created_at
`;

export class EmbeddingRepository {
  constructor(private readonly executor: PostgresQueryExecutor) {}

  async insertMany(
    profile: EmbeddingProfileReference,
    inputs: readonly CreateChunkEmbeddingInput[],
  ): Promise<StoredChunkEmbedding[]> {
    if (inputs.length === 0) {
      return [];
    }

    if (inputs.length > MAX_EMBEDDING_BATCH_SIZE) {
      throw new AppError(
        'INVALID_EMBEDDING_BATCH',
        400,
        'Embedding batch exceeds the maximum supported size',
      );
    }

    const payload = inputs.map((input) => ({
      chunk_id: input.chunkId,
      embedding: serializeVector(input.vector, profile.dimensions),
    }));

    const result = await this.executor.query<ChunkEmbeddingRow>(
      `
        INSERT INTO knowledge.chunk_embeddings AS e (
          chunk_id,
          profile_id,
          dimensions,
          embedding
        )
        SELECT
          embedding_input.chunk_id,
          $1::uuid,
          $2::integer,
          embedding_input.embedding::public.vector
        FROM jsonb_to_recordset($3::jsonb) AS embedding_input (
          chunk_id UUID,
          embedding TEXT
        )
        RETURNING ${EMBEDDING_COLUMNS}
      `,
      [profile.id, profile.dimensions, JSON.stringify(payload)],
    );

    return result.rows.map(toStoredChunkEmbedding);
  }

  async findByChunkAndProfile(
    chunkId: string,
    profileId: string,
  ): Promise<StoredChunkEmbedding | null> {
    const result = await this.executor.query<ChunkEmbeddingRow>(
      `
        SELECT ${EMBEDDING_COLUMNS}
        FROM knowledge.chunk_embeddings AS e
        WHERE e.chunk_id = $1
          AND e.profile_id = $2
      `,
      [chunkId, profileId],
    );

    const row = result.rows[0];

    return row ? toStoredChunkEmbedding(row) : null;
  }

  async findByDocumentAndProfile(
    documentId: string,
    profileId: string,
  ): Promise<StoredChunkEmbedding[]> {
    const result = await this.executor.query<ChunkEmbeddingRow>(
      `
        SELECT ${EMBEDDING_COLUMNS}
        FROM knowledge.chunk_embeddings AS e
        INNER JOIN knowledge.document_chunks AS c
          ON c.id = e.chunk_id
        WHERE c.document_id = $1
          AND e.profile_id = $2
        ORDER BY c.chunk_index ASC
      `,
      [documentId, profileId],
    );

    return result.rows.map(toStoredChunkEmbedding);
  }
}
