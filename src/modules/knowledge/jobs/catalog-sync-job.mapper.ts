import type { CatalogSyncJob, CatalogSyncJobRow } from './catalog-sync-job.types.js';

export function toCatalogSyncJob(row: CatalogSyncJobRow): CatalogSyncJob {
  return {
    id: row.id,
    sourceSystem: row.source_system,
    status: row.status,

    productLimit: row.product_limit,
    categoryLimit: row.category_limit,

    selectionReady: row.selection_ready,

    selectedProductCount: row.selected_product_count,
    selectedCategoryCount: row.selected_category_count,
    selectedCount: row.selected_count,

    createdCount: row.created_count,
    unchangedCount: row.unchanged_count,
    staleCount: row.stale_count,
    conflictCount: row.conflict_count,
    failedCount: row.failed_count,

    processedCount: row.processed_count,

    failureCode: row.failure_code,

    startedAt: row.started_at,
    updatedAt: row.updated_at,
    finishedAt: row.finished_at,
  };
}
