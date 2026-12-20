import type { QueryResult, QueryResultRow } from 'pg';
import type { PostgresTransactionClient } from '../../src/integrations/postgres/postgres.transaction.js';
import { describe, expect, it, vi } from 'vitest';

import {
  createPostgresDatabase,
  PostgresDatabase,
  type PostgresPoolPort,
} from '../../src/integrations/postgres/postgres.database.js';

import { parseEnv } from '../../src/config/env.js';
import { parsePostgresEnv } from '../../src/config/postgres-env.js';
import { AppError } from '../../src/shared/errors/app-error.js';
import { createLogger } from '../../src/shared/logger/logger.js';

class FakePool implements PostgresPoolPort {
  readonly connect = vi.fn<() => Promise<PostgresTransactionClient>>();
  readonly totalCount = 3;
  readonly idleCount = 2;
  readonly waitingCount = 1;

  readonly execute = vi
    .fn<(statement: string, values: unknown[]) => Promise<void>>()
    .mockResolvedValue(undefined);

  readonly end = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);

  async query<Row extends QueryResultRow>(
    statement: string,
    values: unknown[],
  ): Promise<QueryResult<Row>> {
    await this.execute(statement, values);

    return {
      command: 'SELECT',
      rowCount: 0,
      oid: 0,
      rows: [],
      fields: [],
    };
  }
}

describe('PostgreSQL database abstraction', () => {
  it('executes parameterized queries', async () => {
    const pool = new FakePool();
    const database = new PostgresDatabase(pool);

    const result = await database.query('SELECT $1::text AS name', ["O'Reilly"]);

    expect(pool.execute).toHaveBeenCalledExactlyOnceWith('SELECT $1::text AS name', ["O'Reilly"]);

    expect(result.rows).toEqual([]);
  });

  it('supports queries without parameters', async () => {
    const pool = new FakePool();
    const database = new PostgresDatabase(pool);

    await database.query('SELECT 1');

    expect(pool.execute).toHaveBeenCalledExactlyOnceWith('SELECT 1', []);
  });

  it('preserves database errors for the caller', async () => {
    const pool = new FakePool();
    const database = new PostgresDatabase(pool);

    const error = new Error('query failed');
    pool.execute.mockRejectedValueOnce(error);

    await expect(database.query('SELECT 1')).rejects.toBe(error);
  });

  it('reports a reachable database', async () => {
    const pool = new FakePool();
    const database = new PostgresDatabase(pool);

    await expect(database.ping()).resolves.toBe(true);
  });

  it('reports an unavailable database', async () => {
    const pool = new FakePool();
    const database = new PostgresDatabase(pool);

    pool.execute.mockRejectedValueOnce(new Error('connection failed'));

    await expect(database.ping()).resolves.toBe(false);
  });

  it('returns pool statistics', () => {
    const database = new PostgresDatabase(new FakePool());

    expect(database.getStats()).toEqual({
      totalConnections: 3,
      idleConnections: 2,
      waitingRequests: 1,
    });
  });

  it('closes the pool only once', async () => {
    const pool = new FakePool();
    const database = new PostgresDatabase(pool);

    const first = database.close();
    const second = database.close();

    expect(first).toBe(second);

    await first;

    expect(pool.end).toHaveBeenCalledOnce();
  });

  it('rejects queries after shutdown starts', async () => {
    const pool = new FakePool();
    const database = new PostgresDatabase(pool);

    const closing = database.close();

    await expect(database.query('SELECT 1')).rejects.toBeInstanceOf(AppError);

    expect(pool.execute).not.toHaveBeenCalled();

    await closing;
  });

  it('returns false when pinging a closed database', async () => {
    const database = new PostgresDatabase(new FakePool());

    await database.close();

    await expect(database.ping()).resolves.toBe(false);
  });

  it('preserves a pool shutdown failure without closing twice', async () => {
    const pool = new FakePool();
    const database = new PostgresDatabase(pool);

    pool.end.mockRejectedValueOnce(new Error('shutdown failed'));

    const first = database.close();
    const second = database.close();

    expect(first).toBe(second);

    await expect(first).rejects.toThrow('shutdown failed');

    expect(pool.end).toHaveBeenCalledOnce();
  });

  it('constructs a database using the real pool factory', async () => {
    const config = parsePostgresEnv(
      {
        DATABASE_URL:
          'postgresql://knowledge_app:test-password@localhost:5433/knowledge_service_dev',
      },
      'test',
    );

    const logger = createLogger(parseEnv({ NODE_ENV: 'test' }));
    const database = createPostgresDatabase(config, logger);

    try {
      expect(database.getStats()).toEqual({
        totalConnections: 0,
        idleConnections: 0,
        waitingRequests: 0,
      });
    } finally {
      await database.close();
    }
  });
});
