import type { SnapshotReference } from '../../../integrations/storage/snapshot-storage.types.js';

import type { JsonObject } from '../../../shared/types/json.types.js';

import type { SourceIdentity } from '../sources/source.types.js';

export interface CatalogSnapshotDocument {
  source: SourceIdentity & {
    status: 'active';

    sourceUpdatedAt: string;
  };

  title: string;

  content: string;

  contentHash: string;

  metadata: JsonObject;
}

export interface CatalogSnapshot {
  formatVersion: 1;

  scope: 'selected_sample';

  jobId: string;

  sourceSystem: 'taans';

  capturedAt: string;

  selectedProductCount: number;

  selectedCategoryCount: number;

  rejectedCount: number;

  records: CatalogSnapshotDocument[];
}

export interface CatalogSnapshotRecord {
  jobId: string;

  storageProvider: 'local';

  reference: SnapshotReference;

  createdAt: Date;
}

export interface CatalogSnapshotRow {
  job_id: string;

  storage_provider: 'local';

  storage_key: string;

  size_bytes: number;

  sha256: string;

  created_at: Date;
}
