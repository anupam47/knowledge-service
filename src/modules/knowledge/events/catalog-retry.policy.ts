const RETRY_DELAYS_MS = [30_000, 60_000] as const;

export const MAX_CATALOG_SYNC_ATTEMPTS = RETRY_DELAYS_MS.length + 1;

const RETRYABLE_FAILURE_CODES = new Set([
  'CATALOG_RATE_LIMITED',
  'CATALOG_SCAN_TIMEOUT',
  'CATALOG_SERVICE_TIMEOUT',
  'CATALOG_SERVICE_UNAVAILABLE',
  'EMBEDDING_PROVIDER_TIMEOUT',
  'EMBEDDING_PROVIDER_UNAVAILABLE',
  'EMBEDDING_LOCAL_QUOTA_EXCEEDED',
  'EMBEDDING_PROVIDER_RATE_LIMITED',
  'CATALOG_SYNC_WORKER_INTERRUPTED',
]);

export function isRetryableCatalogFailure(failureCode: string): boolean {
  return RETRYABLE_FAILURE_CODES.has(failureCode);
}

export function getCatalogRetryDelayMs(
  failureCode: string | null,
  attemptNumber: number,
): number | null {
  if (failureCode === null || !isRetryableCatalogFailure(failureCode)) {
    return null;
  }

  return RETRY_DELAYS_MS[attemptNumber - 1] ?? null;
}
