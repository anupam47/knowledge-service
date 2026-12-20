import type { QueryResult, QueryResultRow } from 'pg';

import type { MigrationFile } from './migration-files.js';

export interface MigrationClient {
  query<Row extends QueryResultRow>(
    statement: string,
    values?: unknown[],
  ): Promise<QueryResult<Row>>;
}

export type AppliedMigration = Pick<MigrationFile, 'version' | 'filename' | 'checksum'>;

export interface MigrationSummary {
  previouslyApplied: number;
  newlyApplied: string[];
}

type MigrationErrorCode =
  | 'MIGRATION_ROLE_FORBIDDEN'
  | 'MIGRATION_LOCK_UNAVAILABLE'
  | 'MIGRATION_LOCK_RELEASE_FAILED'
  | 'MIGRATION_HISTORY_MISMATCH'
  | 'MIGRATION_EXECUTION_FAILED';

export class MigrationError extends Error {
  constructor(
    public readonly code: MigrationErrorCode,
    message: string,
    public readonly migration?: string,
    public readonly sqlState?: string,
  ) {
    super(message);
    this.name = 'MigrationError';
  }
}

const LOCK_KEY = [197926, 401] as const;

const CREATE_HISTORY_TABLE = `
  CREATE TABLE IF NOT EXISTS knowledge_migrations.schema_migrations (
    version INTEGER PRIMARY KEY CHECK (version BETWEEN 1 AND 9999),
    filename TEXT NOT NULL UNIQUE,
    checksum TEXT NOT NULL CHECK (checksum ~ '^[0-9a-f]{64}$'),
    applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  )
`;

function getSqlState(error: unknown): string | undefined {
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string' &&
    /^[A-Z0-9]{5}$/u.test(error.code)
  ) {
    return error.code;
  }

  return undefined;
}

export function getPendingMigrations(
  migrations: readonly MigrationFile[],
  applied: readonly AppliedMigration[],
): MigrationFile[] {
  for (const [index, recorded] of applied.entries()) {
    const expected = migrations[index];

    if (
      !expected ||
      expected.version !== recorded.version ||
      expected.filename !== recorded.filename ||
      expected.checksum !== recorded.checksum
    ) {
      throw new MigrationError(
        'MIGRATION_HISTORY_MISMATCH',
        'Applied migration history does not match local migration files',
      );
    }
  }

  return migrations.slice(applied.length);
}

async function releaseMigrationLock(client: MigrationClient): Promise<void> {
  const result = await client.query<{ released: boolean }>(
    'SELECT pg_advisory_unlock($1::integer, $2::integer) AS released',
    [...LOCK_KEY],
  );

  if (result.rows[0]?.released !== true) {
    throw new MigrationError('MIGRATION_LOCK_RELEASE_FAILED', 'Unable to release migration lock');
  }
}

async function applyMigration(client: MigrationClient, migration: MigrationFile): Promise<void> {
  await client.query('BEGIN');

  try {
    await client.query(migration.sql);

    await client.query(
      `
        INSERT INTO knowledge_migrations.schema_migrations
          (version, filename, checksum)
        VALUES ($1, $2, $3)
      `,
      [migration.version, migration.filename, migration.checksum],
    );

    await client.query('COMMIT');
  } catch (error: unknown) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Preserve the original migration failure.
      // The dedicated client will be closed by the caller.
    }

    throw new MigrationError(
      'MIGRATION_EXECUTION_FAILED',
      'SQL migration execution failed',
      migration.filename,
      getSqlState(error),
    );
  }
}

export async function runMigrations(
  client: MigrationClient,
  migrations: readonly MigrationFile[],
): Promise<MigrationSummary> {
  const identity = await client.query<{ username: string }>('SELECT current_user AS username');

  if (identity.rows[0]?.username !== 'knowledge_migrator') {
    throw new MigrationError(
      'MIGRATION_ROLE_FORBIDDEN',
      'Migrations require the knowledge_migrator role',
    );
  }

  const lock = await client.query<{ acquired: boolean }>(
    'SELECT pg_try_advisory_lock($1::integer, $2::integer) AS acquired',
    [...LOCK_KEY],
  );

  if (lock.rows[0]?.acquired !== true) {
    throw new MigrationError(
      'MIGRATION_LOCK_UNAVAILABLE',
      'Another migration runner holds the database migration lock',
    );
  }

  let summary: MigrationSummary;

  try {
    await client.query(CREATE_HISTORY_TABLE);

    const history = await client.query<AppliedMigration>(`
      SELECT version, filename, checksum
      FROM knowledge_migrations.schema_migrations
      ORDER BY version
    `);

    const pending = getPendingMigrations(migrations, history.rows);

    const newlyApplied: string[] = [];

    for (const migration of pending) {
      await applyMigration(client, migration);
      newlyApplied.push(migration.filename);
    }

    summary = {
      previouslyApplied: history.rows.length,
      newlyApplied,
    };
  } catch (error: unknown) {
    try {
      await releaseMigrationLock(client);
    } catch {
      // Preserve the original failure.
      // Closing the session releases its advisory locks.
    }

    throw error;
  }

  await releaseMigrationLock(client);

  return summary;
}
