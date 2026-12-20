import type { Environment } from '../../config/env.js';
import { assertBackgroundCatalogAccess } from './catalog-access-policy.js';

import { CatalogClient } from './catalog.client.js';

import { CatalogPaginationCoordinator } from './catalog-pagination.js';

export function createCatalogIntegration(env: Environment, fetcher: typeof fetch = fetch) {
  const client = new CatalogClient(
    {
      baseUrl: env.TAANS_CATALOG_BASE_URL,
      timeoutMs: env.TAANS_CATALOG_TIMEOUT_MS,
    },
    fetcher,
  );

  const pagination = new CatalogPaginationCoordinator(client, {
    pageSize: env.TAANS_CATALOG_PAGE_SIZE,
    maxPages: env.TAANS_CATALOG_MAX_PAGES,
    maxProducts: env.TAANS_CATALOG_MAX_PRODUCTS,
    maxDurationMs: env.TAANS_CATALOG_SCAN_TIMEOUT_MS,
    maxSnapshotBytes: env.TAANS_CATALOG_MAX_SNAPSHOT_BYTES,
  });

  return {
    client,
    pagination,
  };
}

export function createBackgroundCatalogIntegration(
  env: Environment,
  fetcher: typeof fetch = fetch,
) {
  assertBackgroundCatalogAccess(env);

  return createCatalogIntegration(env, fetcher);
}
