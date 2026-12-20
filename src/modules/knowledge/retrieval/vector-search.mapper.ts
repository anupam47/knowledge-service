import type { VectorSearchResult, VectorSearchRow } from './vector-search.types.js';

export function toVectorSearchResult(row: VectorSearchRow): VectorSearchResult {
  return {
    chunkId: row.chunk_id,
    documentId: row.document_id,
    sourceId: row.source_id,
    sourceSystem: row.source_system,
    entityType: row.entity_type,
    externalId: row.external_id,
    title: row.title,
    chunkIndex: row.chunk_index,
    content: row.content,
    cosineDistance: row.cosine_distance,
    cosineSimilarity: 1 - row.cosine_distance,
  };
}
