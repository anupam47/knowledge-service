import type { Environment } from '../src/config/env.js';

import type { PostgresEnvironment } from '../src/config/postgres-env.js';

import { assertManualCatalogSyncAccess } from '../src/modules/knowledge/ingestion/manual-catalog-sync.config.js';

import { assertBackgroundCatalogAccess } from '../src/integrations/taans/catalog-access-policy.js';

import { AppError } from '../src/shared/errors/app-error.js';

const LOCAL_DATABASE_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export type VerificationDatabase = 'knowledge_service_dev' | 'knowledge_service_ci';

export function assertCatalogVerificationAccess(
  environment: Environment,
  postgres: PostgresEnvironment,
  input: Record<string, string | undefined> = process.env,
): VerificationDatabase {
  // Default behavior: retain the existing
  // local development safety restrictions.
  if (input.CATALOG_VERIFICATION_USE_ENV === undefined) {
    assertManualCatalogSyncAccess(environment, postgres);

    return 'knowledge_service_dev';
  }

  // Explicit CI verification mode.
  const url = new URL(postgres.DATABASE_URL);

  if (
    input.CATALOG_VERIFICATION_USE_ENV !== 'true' ||
    input.CI !== 'true' ||
    input.GITHUB_ACTIONS !== 'true' ||
    environment.NODE_ENV !== 'test' ||
    !LOCAL_DATABASE_HOSTS.has(url.hostname) ||
    url.port !== '5433' ||
    decodeURIComponent(url.username) !== 'knowledge_app' ||
    decodeURIComponent(url.pathname.slice(1)) !== 'knowledge_service_ci' ||
    postgres.DATABASE_SSL_MODE !== 'disable'
  ) {
    throw new AppError(
      'CATALOG_VERIFICATION_DISABLED',
      503,
      'Catalogue verification is restricted to approved development or CI databases',
    );
  }

  assertBackgroundCatalogAccess(environment);

  return 'knowledge_service_ci';
}
