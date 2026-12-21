import { describe, expect, it } from 'vitest';

import {
  getCatalogRetryDelayMs,
  MAX_CATALOG_SYNC_ATTEMPTS,
} from '../../src/modules/knowledge/events/catalog-retry.policy.js';

describe('Catalogue retry policy', () => {
  it('schedules bounded exponential backoff for transient failures', () => {
    const transient = [
      'CATALOG_RATE_LIMITED',
      'CATALOG_SCAN_TIMEOUT',
      'CATALOG_SERVICE_TIMEOUT',
      'CATALOG_SERVICE_UNAVAILABLE',
      'EMBEDDING_PROVIDER_TIMEOUT',
      'EMBEDDING_PROVIDER_UNAVAILABLE',
      'EMBEDDING_LOCAL_QUOTA_EXCEEDED',
      'EMBEDDING_PROVIDER_RATE_LIMITED',
      'CATALOG_SYNC_WORKER_INTERRUPTED',
    ];

    for (const code of transient) {
      expect(getCatalogRetryDelayMs(code, 1)).toBe(30_000);
      expect(getCatalogRetryDelayMs(code, 2)).toBe(60_000);
      expect(getCatalogRetryDelayMs(code, 3)).toBeNull();
    }

    expect(MAX_CATALOG_SYNC_ATTEMPTS).toBe(3);
  });

  it('does not retry permanent or unclassified failures', () => {
    const failures = [
      'CATALOG_EVENT_INVALID',
      'CATALOG_DOCUMENT_INVALID',
      'CATALOG_SCAN_INCONSISTENT',
      'CATALOG_SYNC_STATE_CONFLICT',
      'CATALOG_SYNC_PROCESSING_FAILED',
      'EMBEDDING_PROVIDER_AUTH_FAILED',
      'EMBEDDING_PROVIDER_INVALID_RESPONSE',
      'EMBEDDING_INPUT_TOO_LARGE',
    ];

    for (const code of failures) {
      expect(getCatalogRetryDelayMs(code, 1)).toBeNull();
    }
  });

  it('does not retry a successful outcome', () => {
    expect(getCatalogRetryDelayMs(null, 1)).toBeNull();
  });
});
