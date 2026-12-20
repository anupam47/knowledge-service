import type { Environment } from '../../config/env.js';

import { AppError } from '../../shared/errors/app-error.js';

const LOCAL_CATALOG_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export function assertBackgroundCatalogAccess(env: Environment): void {
  const catalogUrl = new URL(env.TAANS_CATALOG_BASE_URL);

  if (env.NODE_ENV === 'production' || !LOCAL_CATALOG_HOSTS.has(catalogUrl.hostname)) {
    throw new AppError(
      'CATALOG_BACKGROUND_ACCESS_DISABLED',
      503,
      'Background catalogue synchronization is not approved for this environment',
    );
  }
}
