import type { JsonObject } from '../../../shared/types/json.types.js';

export interface CreateDocumentChunkInput {
  chunkIndex: number;
  content: string;
  contentHash: string;
  tokenCount: number | null;
  metadata: JsonObject;
}

export interface DocumentChunk extends CreateDocumentChunkInput {
  id: string;
  documentId: string;
  createdAt: Date;
}

export interface ChunkRow {
  id: string;
  document_id: string;
  chunk_index: number;
  content: string;
  content_hash: string;
  token_count: number | null;
  metadata: JsonObject;
  created_at: Date;
}
