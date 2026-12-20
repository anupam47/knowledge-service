export type SourceSystem = 'taans';

export type SourceEntityType = 'product' | 'category';

export type SourceStatus = 'active' | 'inactive' | 'deleted';

export interface SourceIdentity {
  sourceSystem: SourceSystem;
  entityType: SourceEntityType;
  externalId: string;
}

export interface SourceUpsertInput extends SourceIdentity {
  status: SourceStatus;
  sourceUpdatedAt: Date | null;
}

export interface KnowledgeSource extends SourceIdentity {
  id: string;
  status: SourceStatus;
  sourceUpdatedAt: Date | null;
  lastSyncedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface SourceRow {
  id: string;
  source_system: SourceSystem;
  entity_type: SourceEntityType;
  external_id: string;
  status: SourceStatus;
  source_updated_at: Date | null;
  last_synced_at: Date;
  created_at: Date;
  updated_at: Date;
}
