import { describe, expect, it } from 'vitest';

import { parseEnv, type Environment } from '../../src/config/env.js';

import { parsePostgresEnv } from '../../src/config/postgres-env.js';

import { AppError } from '../../src/shared/errors/app-error.js';

import { assertCatalogVerificationAccess } from '../../scripts/catalog-verification.config.js';

const LOCAL_URL =
  'postgresql://knowledge_app:synthetic-password@127.0.0.1:5433/knowledge_service_dev';

const CI_URL = 'postgresql://knowledge_app:synthetic-password@127.0.0.1:5433/knowledge_service_ci';

const LOCAL_CATALOG = 'http://127.0.0.1:3000/api/v1';

const CI_FLAGS = {
  CATALOG_VERIFICATION_USE_ENV: 'true',
  CI: 'true',
  GITHUB_ACTIONS: 'true',
};

interface FixtureOptions {
  nodeEnv?: Environment['NODE_ENV'];

  databaseUrl?: string;

  catalogUrl?: string;

  flags?: Record<string, string | undefined>;
}

function createFixture(options: FixtureOptions = {}) {
  const environment = parseEnv({
    NODE_ENV: options.nodeEnv ?? 'test',

    CLIENT_ORIGIN: 'http://localhost:8379',

    AUTH_SERVICE_BASE_URL: LOCAL_CATALOG,

    TAANS_CATALOG_BASE_URL: options.catalogUrl ?? LOCAL_CATALOG,
  });

  const postgres = parsePostgresEnv(
    {
      DATABASE_URL: options.databaseUrl ?? CI_URL,
    },
    environment.NODE_ENV,
  );

  return {
    environment,

    postgres,

    flags: options.flags ?? CI_FLAGS,
  };
}

describe('Catalogue verification access policy', () => {
  it('allows existing local development verification', () => {
    const fixture = createFixture({
      nodeEnv: 'development',
      databaseUrl: LOCAL_URL,
      flags: {},
    });

    expect(
      assertCatalogVerificationAccess(fixture.environment, fixture.postgres, fixture.flags),
    ).toBe('knowledge_service_dev');
  });

  it('allows explicit isolated GitHub Actions verification', () => {
    const fixture = createFixture();

    expect(
      assertCatalogVerificationAccess(fixture.environment, fixture.postgres, fixture.flags),
    ).toBe('knowledge_service_ci');
  });

  const rejectedCases: {
    name: string;
    options: FixtureOptions;
  }[] = [
    {
      name: 'CI database without explicit verification mode',
      options: {
        flags: {},
      },
    },
    {
      name: 'verification mode outside GitHub Actions',
      options: {
        flags: {
          ...CI_FLAGS,
          GITHUB_ACTIONS: 'false',
        },
      },
    },
    {
      name: 'production environment',
      options: {
        nodeEnv: 'production',
      },
    },
    {
      name: 'development database in CI mode',
      options: {
        databaseUrl: LOCAL_URL,
      },
    },
    {
      name: 'privileged database role',
      options: {
        databaseUrl: CI_URL.replace('knowledge_app', 'knowledge_admin'),
      },
    },
    {
      name: 'remote database hostname',
      options: {
        databaseUrl: CI_URL.replace('127.0.0.1', 'database.example.com'),
      },
    },
    {
      name: 'unexpected database port',
      options: {
        databaseUrl: CI_URL.replace(':5433', ':5432'),
      },
    },
    {
      name: 'remote catalogue service',
      options: {
        catalogUrl: 'https://catalog.example.com/api/v1',
      },
    },
  ];

  it.each(rejectedCases)('rejects $name', ({ options }) => {
    const fixture = createFixture(options);

    expect(() => {
      assertCatalogVerificationAccess(fixture.environment, fixture.postgres, fixture.flags);
    }).toThrow(AppError);
  });
});
