import { describe, expect, it } from 'vitest';

import { parseEnv } from '../../src/config/env.js';

import { parsePostgresEnv } from '../../src/config/postgres-env.js';

import {
  assertManualCatalogSyncAccess,
  parseCatalogSyncArguments,
} from '../../src/modules/knowledge/ingestion/manual-catalog-sync.config.js';

const databaseUrl =
  'postgresql://knowledge_app:fake-test-password@127.0.0.1:5433/knowledge_service_dev';

describe('Manual catalogue synchronization arguments', () => {
  it('provides a small default catalogue sample', () => {
    expect(parseCatalogSyncArguments([])).toEqual({
      productLimit: 5,
      categoryLimit: 3,
    });
  });

  it('parses explicit synchronization limits', () => {
    expect(parseCatalogSyncArguments(['--products', '20', '--categories', '10'])).toEqual({
      productLimit: 20,
      categoryLimit: 10,
    });
  });

  it('supports equals-style arguments', () => {
    expect(parseCatalogSyncArguments(['--products=100', '--categories=10'])).toEqual({
      productLimit: 100,
      categoryLimit: 10,
    });
  });

  it('allows product-only and category-only jobs', () => {
    expect(parseCatalogSyncArguments(['--products', '5', '--categories', '0'])).toEqual({
      productLimit: 5,
      categoryLimit: 0,
    });

    expect(parseCatalogSyncArguments(['--products', '0', '--categories', '5'])).toEqual({
      productLimit: 0,
      categoryLimit: 5,
    });
  });

  it('rejects invalid numeric limits', () => {
    const invalid = ['', '-1', '101', '1.5', 'NaN', 'Infinity', '1e2', '0x10'];

    for (const value of invalid) {
      expect(() => parseCatalogSyncArguments(['--products', value])).toThrow(
        'Expected product and category limits between 0 and 100',
      );
    }
  });

  it('rejects an empty synchronization scope', () => {
    expect(() => parseCatalogSyncArguments(['--products', '0', '--categories', '0'])).toThrow(
      'Expected product and category limits between 0 and 100',
    );
  });

  it('rejects malformed and duplicate arguments', () => {
    const invalid = [
      ['--unknown', '1'],
      ['--products'],
      ['unexpected'],
      ['--products', '5', '--products', '10'],
    ];

    for (const args of invalid) {
      expect(() => parseCatalogSyncArguments(args)).toThrow(
        'Expected product and category limits between 0 and 100',
      );
    }
  });
});

describe('Manual catalogue synchronization access policy', () => {
  const environment = parseEnv({
    NODE_ENV: 'development',

    TAANS_CATALOG_BASE_URL: 'http://localhost:3000/api/v1',
  });

  const postgres = parsePostgresEnv(
    {
      DATABASE_URL: databaseUrl,
    },
    'development',
  );

  it('allows the local development database and catalogue', () => {
    expect(() => {
      assertManualCatalogSyncAccess(environment, postgres);
    }).not.toThrow();
  });

  it('rejects production execution', () => {
    expect(() => {
      assertManualCatalogSyncAccess(
        {
          ...environment,
          NODE_ENV: 'production',
        },
        postgres,
      );
    }).toThrow('Background catalogue synchronization is not approved');
  });

  it('rejects manual execution in test mode', () => {
    expect(() => {
      assertManualCatalogSyncAccess(
        {
          ...environment,
          NODE_ENV: 'test',
        },
        postgres,
      );
    }).toThrow('Manual catalogue synchronization is restricted');
  });

  it('rejects remote catalogue access', () => {
    expect(() => {
      assertManualCatalogSyncAccess(
        {
          ...environment,

          TAANS_CATALOG_BASE_URL: 'https://taans.onrender.com/api/v1',
        },
        postgres,
      );
    }).toThrow('Background catalogue synchronization is not approved');
  });

  it('rejects a non-local database', () => {
    expect(() => {
      assertManualCatalogSyncAccess(environment, {
        ...postgres,

        DATABASE_URL: databaseUrl.replace('127.0.0.1', 'database.example.com'),
      });
    }).toThrow('Manual catalogue synchronization is restricted');
  });

  it('rejects unexpected database roles, ports and names', () => {
    const invalidUrls = [
      databaseUrl.replace('knowledge_app', 'knowledge_admin'),

      databaseUrl.replace(':5433', ':5432'),

      databaseUrl.replace('knowledge_service_dev', 'knowledge_service_prod'),
    ];

    for (const url of invalidUrls) {
      expect(() => {
        assertManualCatalogSyncAccess(environment, {
          ...postgres,
          DATABASE_URL: url,
        });
      }).toThrow('Manual catalogue synchronization is restricted');
    }
  });
});
