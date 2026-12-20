import type { QueryResult, QueryResultRow } from 'pg';
import { describe, expect, it, vi } from 'vitest';

import {
  PostgresDatabase,
  type PostgresPoolPort,
} from '../../src/integrations/postgres/postgres.database.js';

import {
  runPostgresTransaction,
  type PostgresTransactionClient,
} from '../../src/integrations/postgres/postgres.transaction.js';

import { AppError } from '../../src/shared/errors/app-error.js';

class FakeClient implements PostgresTransactionClient {
  readonly execute = vi
    .fn<(statement: string, values: unknown[]) => Promise<string>>()
    .mockImplementation((statement) => Promise.resolve(statement));

  readonly release = vi.fn<(destroy?: boolean) => void>();

  query<Row extends QueryResultRow>(
    statement: string,
    values: unknown[],
  ): Promise<QueryResult<Row>> {
    return this.execute(statement, values).then((command) => ({
      command,
      rowCount: 0,
      oid: 0,
      rows: [],
      fields: [],
    }));
  }
}

class FakePool implements PostgresPoolPort {
  readonly totalCount = 0;
  readonly idleCount = 0;
  readonly waitingCount = 0;

  readonly connect = vi.fn<() => Promise<PostgresTransactionClient>>();

  readonly end = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);

  constructor(client: PostgresTransactionClient) {
    this.connect.mockResolvedValue(client);
  }

  query<Row extends QueryResultRow>(
    _statement: string,
    _values: unknown[],
  ): Promise<QueryResult<Row>> {
    return Promise.reject(new Error('Unexpected pool query'));
  }
}

describe('PostgreSQL transaction management', () => {
  it('executes and commits a successful transaction', async () => {
    const client = new FakeClient();

    const result = await runPostgresTransaction(client, async (transaction) => {
      await transaction.query('INSERT INTO example VALUES ($1)', [10]);
      await transaction.query('SELECT 1');

      return 'completed';
    });

    expect(result).toBe('completed');

    expect(client.execute.mock.calls).toEqual([
      ['BEGIN', []],
      ['INSERT INTO example VALUES ($1)', [10]],
      ['SELECT 1', []],
      ['COMMIT', []],
    ]);

    expect(client.release).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('rolls back when transaction work fails', async () => {
    const client = new FakeClient();
    const error = new Error('Operation failed');

    await expect(
      runPostgresTransaction(client, async (transaction) => {
        await transaction.query('SELECT 1');
        throw error;
      }),
    ).rejects.toBe(error);

    expect(client.execute.mock.calls).toEqual([
      ['BEGIN', []],
      ['SELECT 1', []],
      ['ROLLBACK', []],
    ]);

    expect(client.release).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('destroys the client when BEGIN fails', async () => {
    const client = new FakeClient();
    const error = new Error('BEGIN failed');

    client.execute.mockRejectedValueOnce(error);

    const work = vi.fn<() => Promise<string>>().mockResolvedValue('completed');

    await expect(runPostgresTransaction(client, work)).rejects.toBe(error);

    expect(work).not.toHaveBeenCalled();

    expect(client.release).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('preserves the original error when rollback fails', async () => {
    const client = new FakeClient();
    const error = new Error('Operation failed');

    client.execute.mockImplementation((statement) =>
      statement === 'ROLLBACK'
        ? Promise.reject(new Error('Rollback failed'))
        : Promise.resolve(statement),
    );

    await expect(runPostgresTransaction(client, () => Promise.reject(error))).rejects.toBe(error);

    expect(client.release).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('destroys the client when COMMIT fails', async () => {
    const client = new FakeClient();
    const error = new Error('Commit failed');

    client.execute.mockImplementation((statement) =>
      statement === 'COMMIT' ? Promise.reject(error) : Promise.resolve(statement),
    );

    await expect(runPostgresTransaction(client, () => Promise.resolve('completed'))).rejects.toBe(
      error,
    );

    expect(client.execute.mock.calls).toContainEqual(['ROLLBACK', []]);

    expect(client.release).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('rejects a transaction that PostgreSQL did not commit', async () => {
    const client = new FakeClient();

    client.execute.mockImplementation((statement) =>
      Promise.resolve(statement === 'COMMIT' ? 'ROLLBACK' : statement),
    );

    await expect(
      runPostgresTransaction(client, () => Promise.resolve('completed')),
    ).rejects.toBeInstanceOf(AppError);

    expect(client.release).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('destroys the client when rollback returns an unexpected command', async () => {
    const client = new FakeClient();
    const error = new Error('Operation failed');

    client.execute.mockImplementation((statement) =>
      Promise.resolve(statement === 'ROLLBACK' ? 'UNKNOWN' : statement),
    );

    await expect(runPostgresTransaction(client, () => Promise.reject(error))).rejects.toBe(error);

    expect(client.release).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('rejects queries through an expired transaction executor', async () => {
    const client = new FakeClient();

    const executor = await runPostgresTransaction(client, (transaction) =>
      Promise.resolve(transaction),
    );

    await expect(executor.query('SELECT 1')).rejects.toBeInstanceOf(AppError);

    expect(client.execute.mock.calls).toEqual([
      ['BEGIN', []],
      ['COMMIT', []],
    ]);
  });
});

describe('Database transaction integration', () => {
  it('acquires a dedicated client from the pool', async () => {
    const client = new FakeClient();
    const pool = new FakePool(client);
    const database = new PostgresDatabase(pool);

    await expect(database.withTransaction(() => Promise.resolve('completed'))).resolves.toBe(
      'completed',
    );

    expect(pool.connect).toHaveBeenCalledOnce();
    expect(client.release).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('preserves connection acquisition failures', async () => {
    const pool = new FakePool(new FakeClient());
    const database = new PostgresDatabase(pool);
    const error = new Error('Pool connection failed');

    pool.connect.mockRejectedValueOnce(error);

    await expect(database.withTransaction(() => Promise.resolve('completed'))).rejects.toBe(error);
  });

  it('rejects transactions after database shutdown', async () => {
    const pool = new FakePool(new FakeClient());
    const database = new PostgresDatabase(pool);

    await database.close();

    await expect(
      database.withTransaction(() => Promise.resolve('completed')),
    ).rejects.toBeInstanceOf(AppError);

    expect(pool.connect).not.toHaveBeenCalled();
  });

  it('releases the acquired client if shutdown started during acquisition', async () => {
    const client = new FakeClient();
    const pool = new FakePool(client);
    const database = new PostgresDatabase(pool);

    pool.connect.mockImplementationOnce(() => {
      void database.close();
      return Promise.resolve(client);
    });

    await expect(
      database.withTransaction(() => Promise.resolve('completed')),
    ).rejects.toBeInstanceOf(AppError);

    expect(client.execute).not.toHaveBeenCalled();

    expect(client.release).toHaveBeenCalledExactlyOnceWith(false);

    await database.close();
  });
});
