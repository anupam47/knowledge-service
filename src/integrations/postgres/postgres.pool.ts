import { Pool, type PoolConfig } from 'pg';
import type { Logger } from 'pino';

import type { PostgresEnvironment } from '../../config/postgres-env.js';

export function createPostgresPoolOptions(config: PostgresEnvironment): PoolConfig {
  return {
    connectionString: config.DATABASE_URL,

    ssl: config.DATABASE_SSL_MODE === 'verify-full' ? { rejectUnauthorized: true } : false,

    max: config.DATABASE_POOL_MAX,

    connectionTimeoutMillis: config.DATABASE_CONNECTION_TIMEOUT_MS,

    idleTimeoutMillis: config.DATABASE_IDLE_TIMEOUT_MS,

    statement_timeout: config.DATABASE_STATEMENT_TIMEOUT_MS,

    query_timeout: config.DATABASE_STATEMENT_TIMEOUT_MS + config.DATABASE_CONNECTION_TIMEOUT_MS,

    application_name: 'knowledge-service',

    keepAlive: true,
  };
}

export function createPostgresPool(config: PostgresEnvironment, logger: Logger): Pool {
  const pool = new Pool(createPostgresPoolOptions(config));

  pool.on('error', () => {
    logger.error({ event: 'postgres_idle_client_error' }, 'PostgreSQL idle client failed');
  });

  return pool;
}
