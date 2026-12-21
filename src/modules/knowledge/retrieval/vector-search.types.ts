import type { EmbeddingProfileReference } from '../embeddings/chunk-embedding.types.js';

import type { SourceEntityType, SourceSystem } from '../sources/source.types.js';

export interface VectorSearchInput {
  profile: EmbeddingProfileReference;
  vector: readonly number[];
  limit?: number;
  filters?: {
    entityType?: SourceEntityType;
    externalId?: string;
  };
}

export interface VectorSearchResult {
  chunkId: string;
  documentId: string;
  sourceId: string;
  sourceSystem: SourceSystem;
  entityType: SourceEntityType;
  externalId: string;
  title: string;
  chunkIndex: number;
  content: string;
  cosineDistance: number;
  cosineSimilarity: number;
}

export interface VectorSearchRow {
  chunk_id: string;
  document_id: string;
  source_id: string;
  source_system: SourceSystem;
  entity_type: SourceEntityType;
  external_id: string;
  title: string;
  chunk_index: number;
  content: string;
  cosine_distance: number;
}
