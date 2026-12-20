import type { QueryResult, QueryResultRow } from 'pg';

import { AppError } from '../../shared/errors/app-error.js';

export interface PostgresQueryExecutor {
  query<Row extends QueryResultRow>(
    statement: string,
    values?: readonly unknown[],
  ): Promise<QueryResult<Row>>;
}

export interface PostgresTransactionClient {
  query<Row extends QueryResultRow>(
    statement: string,
    values: unknown[],
  ): Promise<QueryResult<Row>>;

  release(destroy?: boolean): void;
}

export async function runPostgresTransaction<T>(
  client: PostgresTransactionClient,
  work: (transaction: PostgresQueryExecutor) => Promise<T>,
): Promise<T> {
  let active = false;
  let begun = false;
  let committing = false;
  let destroy = true;

  const transaction: PostgresQueryExecutor = {
    query<Row extends QueryResultRow>(
      statement: string,
      values: readonly unknown[] = [],
    ): Promise<QueryResult<Row>> {
      if (!active) {
        return Promise.reject(
          new AppError(
            'DATABASE_TRANSACTION_CLOSED',
            500,
            'Database transaction is no longer active',
          ),
        );
      }

      return client.query<Row>(statement, [...values]);
    },
  };

  try {
    await client.query('BEGIN', []);

    begun = true;
    active = true;

    const result = await work(transaction);

    active = false;
    committing = true;

    const commit = await client.query('COMMIT', []);

    if (commit.command !== 'COMMIT') {
      throw new AppError(
        'DATABASE_TRANSACTION_ABORTED',
        500,
        'Database transaction did not commit',
      );
    }

    destroy = false;

    return result;
  } catch (error: unknown) {
    active = false;

    if (begun) {
      try {
        const rollback = await client.query('ROLLBACK', []);

        destroy = committing || rollback.command !== 'ROLLBACK';
      } catch {
        destroy = true;
      }
    }

    throw error;
  } finally {
    client.release(destroy);
  }
}
