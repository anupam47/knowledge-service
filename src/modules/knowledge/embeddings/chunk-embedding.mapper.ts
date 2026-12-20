import type { ChunkEmbeddingRow, StoredChunkEmbedding } from './chunk-embedding.types.js';

export function toStoredChunkEmbedding(row: ChunkEmbeddingRow): StoredChunkEmbedding {
  return {
    chunkId: row.chunk_id,
    profileId: row.profile_id,
    dimensions: row.dimensions,
    createdAt: row.created_at,
  };
}
