import { describe, expect, it } from 'vitest';

import { EnvironmentError } from '../../src/config/env.js';
import { parsePostgresEnv } from '../../src/config/postgres-env.js';

const databaseUrl = 'postgresql://knowledge_app:test-password@localhost:5433/knowledge_service_dev';

describe('PostgreSQL environment configuration', () => {
  it('applies safe development defaults', () => {
    const config = parsePostgresEnv({ DATABASE_URL: databaseUrl }, 'development');

    expect(config).toEqual({
      DATABASE_URL: databaseUrl,
      DATABASE_SSL_MODE: 'disable',
      DATABASE_POOL_MAX: 10,
      DATABASE_CONNECTION_TIMEOUT_MS: 5000,
      DATABASE_IDLE_TIMEOUT_MS: 30000,
      DATABASE_STATEMENT_TIMEOUT_MS: 15000,
    });
  });

  it('accepts the postgres URL protocol and default port', () => {
    const url = 'postgres://test-user:test-password@localhost/test-db';

    const config = parsePostgresEnv({ DATABASE_URL: url }, 'test');

    expect(config.DATABASE_URL).toBe(url);
    expect(config.DATABASE_SSL_MODE).toBe('disable');
  });

  it('parses custom numeric configuration', () => {
    const config = parsePostgresEnv(
      {
        DATABASE_URL: databaseUrl,
        DATABASE_POOL_MAX: '5',
        DATABASE_CONNECTION_TIMEOUT_MS: '3000',
        DATABASE_IDLE_TIMEOUT_MS: '20000',
        DATABASE_STATEMENT_TIMEOUT_MS: '10000',
      },
      'development',
    );

    expect(config.DATABASE_POOL_MAX).toBe(5);
    expect(config.DATABASE_CONNECTION_TIMEOUT_MS).toBe(3000);
    expect(config.DATABASE_IDLE_TIMEOUT_MS).toBe(20000);
    expect(config.DATABASE_STATEMENT_TIMEOUT_MS).toBe(10000);
  });

  it('defaults production to verified TLS', () => {
    const config = parsePostgresEnv({ DATABASE_URL: databaseUrl }, 'production');

    expect(config.DATABASE_SSL_MODE).toBe('verify-full');
  });

  it('allows explicitly configured verified TLS', () => {
    const config = parsePostgresEnv(
      {
        DATABASE_URL: databaseUrl,
        DATABASE_SSL_MODE: 'verify-full',
      },
      'development',
    );

    expect(config.DATABASE_SSL_MODE).toBe('verify-full');
  });

  it('rejects disabled TLS in production', () => {
    expect(() =>
      parsePostgresEnv(
        {
          DATABASE_URL: databaseUrl,
          DATABASE_SSL_MODE: 'disable',
        },
        'production',
      ),
    ).toThrow(EnvironmentError);
  });

  it('requires a database connection URL', () => {
    expect(() => parsePostgresEnv({}, 'development')).toThrow(EnvironmentError);
  });

  it.each([
    'not-a-url',
    'https://user:password@localhost/database',
    'postgresql://user:password@/database',
    'postgresql://user:password@localhost:0/database',
    'postgresql://user@localhost/database',
    'postgresql://:password@localhost/database',
    'postgresql://user:password@localhost/',
    'postgresql://user:password@localhost/db/nested',
    'postgresql://user:password@localhost/db%2Fnested',
    'postgresql://user:password@localhost/db?sslmode=disable',
    'postgresql://user:password@localhost/db#fragment',
    'postgresql://user:bad%ZZ@localhost/db',
    'postgresql://user%00:password@localhost/db',
    'postgresql://user:password%00@localhost/db',
    'postgresql://user:password@localhost/db%00',
  ])('rejects invalid connection URL %#', (url) => {
    expect(() => parsePostgresEnv({ DATABASE_URL: url }, 'development')).toThrow(EnvironmentError);
  });

  it.each([
    { DATABASE_POOL_MAX: '0' },
    { DATABASE_POOL_MAX: '51' },
    { DATABASE_POOL_MAX: '1.5' },
    { DATABASE_POOL_MAX: 'invalid' },
    { DATABASE_CONNECTION_TIMEOUT_MS: '99' },
    { DATABASE_CONNECTION_TIMEOUT_MS: '30001' },
    { DATABASE_IDLE_TIMEOUT_MS: '999' },
    { DATABASE_IDLE_TIMEOUT_MS: '300001' },
    { DATABASE_STATEMENT_TIMEOUT_MS: '99' },
    { DATABASE_STATEMENT_TIMEOUT_MS: '120001' },
    { DATABASE_SSL_MODE: 'insecure' },
  ])('rejects invalid database settings %#', (input) => {
    expect(() => parsePostgresEnv({ DATABASE_URL: databaseUrl, ...input }, 'development')).toThrow(
      EnvironmentError,
    );
  });

  it('does not expose credentials in validation errors', () => {
    try {
      parsePostgresEnv(
        {
          DATABASE_URL: 'postgresql://user:private-secret@localhost/db?sslmode=disable',
        },
        'development',
      );

      throw new Error('Expected configuration to fail');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(EnvironmentError);

      expect(error).toMatchObject({
        message: 'Invalid environment configuration',
        fields: ['DATABASE_URL'],
      });

      expect(JSON.stringify(error)).not.toContain('private-secret');
    }
  });
});
