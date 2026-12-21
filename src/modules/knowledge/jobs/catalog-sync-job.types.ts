import type { CatalogIngestionOutcome } from '../ingestion/catalog-ingestion.types.js';

export type CatalogSyncJobStatus = 'queued' | 'running' | 'completed' | 'partial' | 'failed';

export type CatalogSyncRecordOutcome = CatalogIngestionOutcome | 'failed';

export interface CatalogSyncJobInput {
  productLimit: number;
  categoryLimit: number;
}

export interface CatalogSyncSelection {
  productCount: number;
  categoryCount: number;
}

export interface CatalogSyncJob {
  id: string;
  sourceSystem: 'taans';
  status: CatalogSyncJobStatus;

  productLimit: number;
  categoryLimit: number;

  selectionReady: boolean;

  selectedProductCount: number;
  selectedCategoryCount: number;
  selectedCount: number;

  createdCount: number;
  unchangedCount: number;
  staleCount: number;
  conflictCount: number;
  failedCount: number;

  processedCount: number;

  failureCode: string | null;

  startedAt: Date;
  updatedAt: Date;
  finishedAt: Date | null;
}

export interface CatalogSyncJobRow {
  id: string;
  source_system: 'taans';
  status: CatalogSyncJobStatus;

  product_limit: number;
  category_limit: number;

  selection_ready: boolean;

  selected_product_count: number;
  selected_category_count: number;
  selected_count: number;

  created_count: number;
  unchanged_count: number;
  stale_count: number;
  conflict_count: number;
  failed_count: number;

  processed_count: number;

  failure_code: string | null;

  started_at: Date;
  updated_at: Date;
  finished_at: Date | null;
}
