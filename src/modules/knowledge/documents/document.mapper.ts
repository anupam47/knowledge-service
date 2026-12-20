import type { DocumentRow, KnowledgeDocument } from './document.types.js';

export function toKnowledgeDocument(row: DocumentRow): KnowledgeDocument {
  return {
    id: row.id,
    sourceId: row.source_id,
    revision: row.revision,
    title: row.title,
    content: row.content,
    contentHash: row.content_hash,
    sourceUpdatedAt: row.source_updated_at,
    metadata: row.metadata,
    isCurrent: row.is_current,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
