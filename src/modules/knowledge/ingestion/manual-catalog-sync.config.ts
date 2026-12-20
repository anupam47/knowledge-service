import { parseArgs } from 'node:util';

import type { Environment } from '../../../config/env.js';

import type { PostgresEnvironment } from '../../../config/postgres-env.js';

import { assertBackgroundCatalogAccess } from '../../../integrations/taans/catalog-access-policy.js';

import { AppError } from '../../../shared/errors/app-error.js';

import type { CatalogSyncJobInput } from '../jobs/catalog-sync-job.types.js';

const LOCAL_DATABASE_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

function invalidArguments(): AppError {
  return new AppError(
    'CATALOG_SYNC_INVALID_ARGUMENTS',
    400,
    'Expected product and category limits between 0 and 100',
  );
}

function parseLimit(value: string): number {
  if (!/^(?:0|[1-9][0-9]{0,2})$/u.test(value)) {
    throw invalidArguments();
  }

  const number = Number(value);

  if (number > 100) {
    throw invalidArguments();
  }

  return number;
}

export function parseCatalogSyncArguments(args: readonly string[]): CatalogSyncJobInput {
  try {
    const parsed = parseArgs({
      args: [...args],

      options: {
        products: {
          type: 'string',
          default: '5',
        },

        categories: {
          type: 'string',
          default: '3',
        },
      },

      strict: true,
      allowPositionals: false,
      tokens: true,
    });

    const seen = new Set<string>();

    for (const token of parsed.tokens) {
      if (token.kind !== 'option') {
        continue;
      }

      if (seen.has(token.name)) {
        throw invalidArguments();
      }

      seen.add(token.name);
    }

    const productLimit = parseLimit(parsed.values.products ?? '5');

    const categoryLimit = parseLimit(parsed.values.categories ?? '3');

    if (productLimit + categoryLimit === 0) {
      throw invalidArguments();
    }

    return {
      productLimit,
      categoryLimit,
    };
  } catch {
    throw invalidArguments();
  }
}

export function assertManualCatalogSyncAccess(
  environment: Environment,
  postgres: PostgresEnvironment,
): void {
  // Reuse the existing Taans background access policy.
  assertBackgroundCatalogAccess(environment);

  const url = new URL(postgres.DATABASE_URL);

  if (
    environment.NODE_ENV !== 'development' ||
    !LOCAL_DATABASE_HOSTS.has(url.hostname) ||
    url.port !== '5433' ||
    decodeURIComponent(url.username) !== 'knowledge_app' ||
    decodeURIComponent(url.pathname.slice(1)) !== 'knowledge_service_dev'
  ) {
    throw new AppError(
      'CATALOG_MANUAL_SYNC_DISABLED',
      503,
      'Manual catalogue synchronization is restricted to the local development database',
    );
  }
}
