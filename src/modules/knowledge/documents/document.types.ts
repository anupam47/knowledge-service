import type { JsonObject } from '../../../shared/types/json.types.js';

export interface CreateDocumentRevisionInput {
  sourceId: string;
  revision: number;
  title: string;
  content: string;
  contentHash: string;
  sourceUpdatedAt: Date | null;
  metadata: JsonObject;
}

export interface KnowledgeDocument extends CreateDocumentRevisionInput {
  id: string;
  isCurrent: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface DocumentRow {
  id: string;
  source_id: string;
  revision: number;
  title: string;
  content: string;
  content_hash: string;
  source_updated_at: Date | null;
  metadata: JsonObject;
  is_current: boolean;
  created_at: Date;
  updated_at: Date;
}
