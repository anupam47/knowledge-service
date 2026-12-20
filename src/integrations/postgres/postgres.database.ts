import type { QueryResult, QueryResultRow } from 'pg';
import type { Logger } from 'pino';

import type { PostgresEnvironment } from '../../config/postgres-env.js';
import { AppError } from '../../shared/errors/app-error.js';
import { createPostgresPool } from './postgres.pool.js';

import {
  runPostgresTransaction,
  type PostgresQueryExecutor,
  type PostgresTransactionClient,
} from './postgres.transaction.js';

export interface PostgresPoolPort {
  readonly totalCount: number;
  readonly idleCount: number;
  readonly waitingCount: number;

  query<Row extends QueryResultRow>(
    statement: string,
    values: unknown[],
  ): Promise<QueryResult<Row>>;

  connect(): Promise<PostgresTransactionClient>;

  end(): Promise<void>;
}

function closedDatabaseError(): AppError {
  return new AppError('DATABASE_UNAVAILABLE', 503, 'Database connection pool is closed');
}

export class PostgresDatabase implements PostgresQueryExecutor {
  private closePromise: Promise<void> | null = null;

  constructor(private readonly pool: PostgresPoolPort) {}

  query<Row extends QueryResultRow>(
    statement: string,
    values: readonly unknown[] = [],
  ): Promise<QueryResult<Row>> {
    if (this.closePromise !== null) {
      return Promise.reject(closedDatabaseError());
    }

    return this.pool.query<Row>(statement, [...values]);
  }

  async withTransaction<T>(work: (transaction: PostgresQueryExecutor) => Promise<T>): Promise<T> {
    if (this.closePromise !== null) {
      throw closedDatabaseError();
    }

    const client = await this.pool.connect();

    if (this.closePromise !== null) {
      client.release(false);
      throw closedDatabaseError();
    }

    return runPostgresTransaction(client, work);
  }

  async ping(): Promise<boolean> {
    try {
      await this.query('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }

  getStats() {
    return {
      totalConnections: this.pool.totalCount,
      idleConnections: this.pool.idleCount,
      waitingRequests: this.pool.waitingCount,
    };
  }

  close(): Promise<void> {
    this.closePromise ??= Promise.resolve().then(() => this.pool.end());

    return this.closePromise;
  }
}

export function createPostgresDatabase(
  config: PostgresEnvironment,
  logger: Logger,
): PostgresDatabase {
  return new PostgresDatabase(createPostgresPool(config, logger));
}
