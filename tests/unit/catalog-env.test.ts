import { describe, expect, it } from 'vitest';

import { EnvironmentError, parseEnv } from '../../src/config/env.js';

describe('Catalogue environment configuration', () => {
  it('provides safe default settings', () => {
    const env = parseEnv({});

    expect(env).toMatchObject({
      TAANS_CATALOG_TIMEOUT_MS: 10000,
      TAANS_CATALOG_PAGE_SIZE: 20,
      TAANS_CATALOG_MAX_PAGES: 100,
      TAANS_CATALOG_MAX_PRODUCTS: 2000,
      TAANS_CATALOG_SCAN_TIMEOUT_MS: 120000,
      TAANS_CATALOG_MAX_SNAPSHOT_BYTES: 16777216,
    });
  });

  it('accepts custom catalogue settings', () => {
    const env = parseEnv({
      TAANS_CATALOG_TIMEOUT_MS: '5000',
      TAANS_CATALOG_PAGE_SIZE: '10',
      TAANS_CATALOG_MAX_PAGES: '50',
      TAANS_CATALOG_MAX_PRODUCTS: '500',
      TAANS_CATALOG_SCAN_TIMEOUT_MS: '60000',
      TAANS_CATALOG_MAX_SNAPSHOT_BYTES: '1048576',
    });

    expect(env).toMatchObject({
      TAANS_CATALOG_TIMEOUT_MS: 5000,
      TAANS_CATALOG_PAGE_SIZE: 10,
      TAANS_CATALOG_MAX_PAGES: 50,
      TAANS_CATALOG_MAX_PRODUCTS: 500,
      TAANS_CATALOG_SCAN_TIMEOUT_MS: 60000,
      TAANS_CATALOG_MAX_SNAPSHOT_BYTES: 1048576,
    });
  });

  it.each([
    { key: 'TAANS_CATALOG_TIMEOUT_MS', value: '0' },
    { key: 'TAANS_CATALOG_TIMEOUT_MS', value: '30001' },
    { key: 'TAANS_CATALOG_TIMEOUT_MS', value: 'invalid' },
    { key: 'TAANS_CATALOG_PAGE_SIZE', value: '0' },
    { key: 'TAANS_CATALOG_PAGE_SIZE', value: '101' },
    { key: 'TAANS_CATALOG_PAGE_SIZE', value: '1.5' },
    { key: 'TAANS_CATALOG_MAX_PAGES', value: '0' },
    { key: 'TAANS_CATALOG_MAX_PAGES', value: '1001' },
    { key: 'TAANS_CATALOG_MAX_PRODUCTS', value: '0' },
    { key: 'TAANS_CATALOG_MAX_PRODUCTS', value: '10001' },
    { key: 'TAANS_CATALOG_SCAN_TIMEOUT_MS', value: '999' },
    { key: 'TAANS_CATALOG_SCAN_TIMEOUT_MS', value: '300001' },
    { key: 'TAANS_CATALOG_MAX_SNAPSHOT_BYTES', value: '1023' },
    { key: 'TAANS_CATALOG_MAX_SNAPSHOT_BYTES', value: '67108865' },
  ])('rejects invalid $key: $value', ({ key, value }) => {
    expect(() =>
      parseEnv({
        [key]: value,
      }),
    ).toThrow(EnvironmentError);
  });
});
