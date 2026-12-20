import type { ChunkRow, DocumentChunk } from './chunk.types.js';

export function toDocumentChunk(row: ChunkRow): DocumentChunk {
  return {
    id: row.id,
    documentId: row.document_id,
    chunkIndex: row.chunk_index,
    content: row.content,
    contentHash: row.content_hash,
    tokenCount: row.token_count,
    metadata: row.metadata,
    createdAt: row.created_at,
  };
}
