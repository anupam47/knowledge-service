import type { KnowledgeSource, SourceRow } from './source.types.js';

export function toKnowledgeSource(row: SourceRow): KnowledgeSource {
  return {
    id: row.id,
    sourceSystem: row.source_system,
    entityType: row.entity_type,
    externalId: row.external_id,
    status: row.status,
    sourceUpdatedAt: row.source_updated_at,
    lastSyncedAt: row.last_synced_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
