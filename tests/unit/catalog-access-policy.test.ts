import { describe, expect, it, vi } from 'vitest';

import { parseEnv } from '../../src/config/env.js';

import { assertBackgroundCatalogAccess } from '../../src/integrations/taans/catalog-access-policy.js';

import { createBackgroundCatalogIntegration } from '../../src/integrations/taans/catalog.integration.js';

describe('Background catalogue access policy', () => {
  it.each([
    'http://localhost:3000/api/v1',
    'http://127.0.0.1:3000/api/v1',
    'http://[::1]:3000/api/v1',
  ])('allows local development catalogue: %s', (baseUrl) => {
    const env = parseEnv({
      NODE_ENV: 'development',
      TAANS_CATALOG_BASE_URL: baseUrl,
    });

    expect(() => {
      assertBackgroundCatalogAccess(env);
    }).not.toThrow();
  });

  it('allows a local test catalogue', () => {
    const env = parseEnv({
      NODE_ENV: 'test',
      TAANS_CATALOG_BASE_URL: 'http://localhost:3000/api/v1',
    });

    expect(() => {
      assertBackgroundCatalogAccess(env);
    }).not.toThrow();
  });

  it.each([
    'https://taans.onrender.com/api/v1',
    'https://catalog.example/api/v1',
    'http://localhost.example/api/v1',
  ])('rejects an external background catalogue: %s', (baseUrl) => {
    const env = parseEnv({
      NODE_ENV: 'development',
      TAANS_CATALOG_BASE_URL: baseUrl,
    });

    expect(() => {
      assertBackgroundCatalogAccess(env);
    }).toThrow('Background catalogue synchronization is not approved for this environment');
  });

  it.each(['https://taans.onrender.com/api/v1', 'http://localhost:3000/api/v1'])(
    'rejects unapproved production background access: %s',
    (baseUrl) => {
      const env = parseEnv({
        NODE_ENV: 'production',
        CLIENT_ORIGIN: 'https://tejas.example',
        AUTH_SERVICE_BASE_URL: 'https://taans.example/api/v1',
        TAANS_CATALOG_BASE_URL: baseUrl,
      });

      expect(() => {
        assertBackgroundCatalogAccess(env);
      }).toThrow('Background catalogue synchronization is not approved for this environment');
    },
  );

  it('creates an approved local background integration', () => {
    const env = parseEnv({
      NODE_ENV: 'development',
      TAANS_CATALOG_BASE_URL: 'http://localhost:3000/api/v1',
    });

    const fetcher = vi.fn<typeof fetch>();

    const integration = createBackgroundCatalogIntegration(env, fetcher);

    expect(integration.client).toBeDefined();
    expect(integration.pagination).toBeDefined();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('blocks an unapproved background integration before HTTP requests', () => {
    const env = parseEnv({
      NODE_ENV: 'development',
      TAANS_CATALOG_BASE_URL: 'https://taans.onrender.com/api/v1',
    });

    const fetcher = vi.fn<typeof fetch>();

    expect(() => {
      createBackgroundCatalogIntegration(env, fetcher);
    }).toThrow('Background catalogue synchronization is not approved for this environment');

    expect(fetcher).not.toHaveBeenCalled();
  });
});
