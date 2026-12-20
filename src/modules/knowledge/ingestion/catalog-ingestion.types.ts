export type CatalogIngestionOutcome = 'created' | 'unchanged' | 'stale' | 'conflict';

export interface CatalogIngestionResult {
  outcome: CatalogIngestionOutcome;

  sourceId: string;

  documentId: string | null;

  revision: number | null;
}
