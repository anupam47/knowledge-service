import type { EmbeddingProfile } from './embedding.types.js';

export type EmbeddingProfileReference = Pick<EmbeddingProfile, 'id' | 'dimensions'>;

export interface CreateChunkEmbeddingInput {
  chunkId: string;
  vector: readonly number[];
}

export interface StoredChunkEmbedding {
  chunkId: string;
  profileId: string;
  dimensions: number;
  createdAt: Date;
}

export interface ChunkEmbeddingRow {
  chunk_id: string;
  profile_id: string;
  dimensions: number;
  created_at: Date;
}
