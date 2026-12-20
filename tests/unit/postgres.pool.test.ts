import { describe, expect, it, vi } from 'vitest';

import { parseEnv } from '../../src/config/env.js';
import { parsePostgresEnv } from '../../src/config/postgres-env.js';
import {
  createPostgresPool,
  createPostgresPoolOptions,
} from '../../src/integrations/postgres/postgres.pool.js';
import { createLogger } from '../../src/shared/logger/logger.js';

const databaseUrl = 'postgresql://knowledge_app:test-password@localhost:5433/knowledge_service_dev';

describe('PostgreSQL connection pool', () => {
  it('applies configured connection pool settings', () => {
    const config = parsePostgresEnv({ DATABASE_URL: databaseUrl }, 'development');

    expect(createPostgresPoolOptions(config)).toEqual({
      connectionString: databaseUrl,
      ssl: false,
      max: 10,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 30000,
      statement_timeout: 15000,
      query_timeout: 20000,
      application_name: 'knowledge-service',
      keepAlive: true,
    });
  });

  it('requires certificate verification in production', () => {
    const config = parsePostgresEnv({ DATABASE_URL: databaseUrl }, 'production');

    expect(createPostgresPoolOptions(config).ssl).toEqual({
      rejectUnauthorized: true,
    });
  });

  it('uses custom pool size and timeout configuration', () => {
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

    expect(createPostgresPoolOptions(config)).toMatchObject({
      max: 5,
      connectionTimeoutMillis: 3000,
      idleTimeoutMillis: 20000,
      statement_timeout: 10000,
      query_timeout: 13000,
    });
  });

  it('creates connections lazily', async () => {
    const config = parsePostgresEnv({ DATABASE_URL: databaseUrl }, 'test');

    const logger = createLogger(parseEnv({ NODE_ENV: 'test' }));
    const pool = createPostgresPool(config, logger);

    try {
      expect(pool.totalCount).toBe(0);
      expect(pool.idleCount).toBe(0);
      expect(pool.waitingCount).toBe(0);
    } finally {
      await pool.end();
    }
  });

  it('handles idle connection errors without logging private details', async () => {
    const config = parsePostgresEnv({ DATABASE_URL: databaseUrl }, 'test');

    const logger = createLogger(parseEnv({ NODE_ENV: 'test' }));
    const errorSpy = vi.spyOn(logger, 'error');

    const pool = createPostgresPool(config, logger);

    try {
      pool.emit('error', new Error('private connection details'));

      expect(errorSpy).toHaveBeenCalledExactlyOnceWith(
        { event: 'postgres_idle_client_error' },
        'PostgreSQL idle client failed',
      );
    } finally {
      await pool.end();
    }
  });
});
