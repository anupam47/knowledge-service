import { EnvironmentError, type Environment } from '../../../config/env.js';

import type { PostgresEnvironment } from '../../../config/postgres-env.js';

import type { PostgresDatabase } from '../../../integrations/postgres/postgres.database.js';

import { assertManualCatalogSyncAccess } from './manual-catalog-sync.config.js';

import { CatalogSyncRequestService } from './catalog-sync-request.service.js';

export function createCatalogSyncRequestIntegration(
  env: Environment,
  postgres: PostgresEnvironment,
  database: Pick<PostgresDatabase, 'query' | 'withTransaction'>,
  input: Record<string, string | undefined> = process.env,
): CatalogSyncRequestService | undefined {
  const enabled = input.KNOWLEDGE_CATALOG_SYNC_ENABLED ?? 'false';

  if (enabled === 'false') {
    return undefined;
  }

  if (enabled !== 'true' || env.NODE_ENV !== 'development') {
    throw new EnvironmentError(['KNOWLEDGE_CATALOG_SYNC_ENABLED']);
  }

  assertManualCatalogSyncAccess(env, postgres);

  return new CatalogSyncRequestService(database);
}
