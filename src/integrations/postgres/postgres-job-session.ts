import type { Pool, QueryResultRow } from 'pg';

import { AppError } from '../../shared/errors/app-error.js';

import type { PostgresDatabase } from './postgres.database.js';

import { runPostgresTransaction, type PostgresTransactionClient } from './postgres.transaction.js';

export type PostgresJobSession = Pick<PostgresDatabase, 'query' | 'withTransaction'>;

export async function withPostgresJobSession<T>(
  pool: Pool,
  jobId: string,
  work: (session: PostgresJobSession) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();

  let active = true;
  let locked = false;
  let broken = false;
  let transactionActive = false;

  function onConnectionError(): void {
    broken = true;
  }

  function assertActive(): void {
    if (!active || broken) {
      throw new AppError('DATABASE_JOB_SESSION_CLOSED', 503, 'Job database session is unavailable');
    }
  }

  client.on('error', onConnectionError);

  try {
    const result = await client.query<{ acquired: boolean }>(
      `
        SELECT pg_try_advisory_lock(
          hashtextextended($1::text, 0)
        ) AS acquired
      `,
      ['knowledge:catalog-job:' + jobId],
    );

    if (result.rows[0]?.acquired !== true) {
      throw new AppError(
        'CATALOG_JOB_ALREADY_OWNED',
        409,
        'Catalogue job is owned by another worker',
      );
    }

    locked = true;

    const session: PostgresJobSession = {
      query<Row extends QueryResultRow>(statement: string, values: readonly unknown[] = []) {
        assertActive();

        if (transactionActive) {
          throw new AppError(
            'DATABASE_TRANSACTION_CONFLICT',
            500,
            'Unexpected query outside active transaction',
          );
        }

        return client.query<Row>(statement, [...values]);
      },

      async withTransaction(work) {
        assertActive();

        if (transactionActive) {
          throw new AppError(
            'DATABASE_TRANSACTION_CONFLICT',
            500,
            'Nested job transactions are not supported',
          );
        }

        transactionActive = true;

        const transactionClient: PostgresTransactionClient = {
          query<Row extends QueryResultRow>(statement: string, values: unknown[]) {
            assertActive();

            return client.query<Row>(statement, values);
          },

          release(destroy) {
            if (destroy) {
              broken = true;
            }
          },
        };

        try {
          return await runPostgresTransaction(transactionClient, work);
        } finally {
          transactionActive = false;
        }
      },
    };

    const outcome = await work(session);

    assertActive();

    return outcome;
  } finally {
    active = false;

    let destroy = broken || !locked;

    try {
      if (locked && !broken) {
        const result = await client.query<{ released: boolean }>(
          `
            SELECT pg_advisory_unlock(
              hashtextextended($1::text, 0)
            ) AS released
          `,
          ['knowledge:catalog-job:' + jobId],
        );

        destroy = result.rows[0]?.released !== true;
      }
    } catch {
      destroy = true;
    } finally {
      client.removeListener('error', onConnectionError);

      client.release(destroy || broken);
    }
  }
}
