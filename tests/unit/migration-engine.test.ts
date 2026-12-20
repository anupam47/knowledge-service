import type { QueryResult, QueryResultRow } from 'pg';
import { describe, expect, it } from 'vitest';

import {
  getPendingMigrations,
  runMigrations,
  type MigrationClient,
} from '../../src/integrations/postgres/migrations/migration-engine.js';

import type { MigrationFile } from '../../src/integrations/postgres/migrations/migration-files.js';

type Reply = Record<string, unknown>[] | Error;

class FakeMigrationClient implements MigrationClient {
  readonly calls: {
    statement: string;
    values: unknown[];
  }[] = [];

  constructor(private readonly replies: Reply[]) {}

  query<Row extends QueryResultRow>(
    statement: string,
    values: unknown[] = [],
  ): Promise<QueryResult<Row>> {
    this.calls.push({ statement, values });

    const reply = this.replies.shift();

    if (reply === undefined) {
      return Promise.reject(new Error('Unexpected database query'));
    }

    if (reply instanceof Error) {
      return Promise.reject(reply);
    }

    return Promise.resolve({
      command: 'TEST',
      rowCount: reply.length,
      oid: 0,
      rows: reply as Row[],
      fields: [],
    });
  }
}

const first: MigrationFile = {
  version: 1,
  filename: '0001_first.sql',
  checksum: 'a'.repeat(64),
  sql: 'SELECT 1;',
};

const second: MigrationFile = {
  version: 2,
  filename: '0002_second.sql',
  checksum: 'b'.repeat(64),
  sql: 'SELECT 2;',
};

const recorded = {
  version: first.version,
  filename: first.filename,
  checksum: first.checksum,
};

const identity = [{ username: 'knowledge_migrator' }];
const acquired = [{ acquired: true }];
const released = [{ released: true }];

describe('Migration history validation', () => {
  it('returns all migrations when no history exists', () => {
    expect(getPendingMigrations([first, second], [])).toEqual([first, second]);
  });

  it('returns only pending migrations', () => {
    expect(getPendingMigrations([first, second], [recorded])).toEqual([second]);
  });

  it('rejects modified migration checksums', () => {
    expect(() =>
      getPendingMigrations([first], [{ ...recorded, checksum: 'c'.repeat(64) }]),
    ).toThrow('Applied migration history does not match');
  });

  it('rejects missing local migration files', () => {
    expect(() => getPendingMigrations([], [recorded])).toThrow(
      'Applied migration history does not match',
    );
  });

  it('rejects renamed migration files', () => {
    expect(() =>
      getPendingMigrations([first], [{ ...recorded, filename: '0001_renamed.sql' }]),
    ).toThrow('Applied migration history does not match');
  });

  it('rejects inconsistent migration versions', () => {
    expect(() => getPendingMigrations([first], [{ ...recorded, version: 2 }])).toThrow(
      'Applied migration history does not match',
    );
  });
});

describe('Migration execution engine', () => {
  it('executes pending migrations and stores their checksums', async () => {
    const client = new FakeMigrationClient([identity, acquired, [], [], [], [], [], [], released]);

    await expect(runMigrations(client, [first])).resolves.toEqual({
      previouslyApplied: 0,
      newlyApplied: [first.filename],
    });

    expect(client.calls[4]?.statement).toBe('BEGIN');
    expect(client.calls[5]?.statement).toBe(first.sql);

    expect(client.calls[6]?.values).toEqual([first.version, first.filename, first.checksum]);

    expect(client.calls[7]?.statement).toBe('COMMIT');
  });

  it('skips migrations already recorded in history', async () => {
    const client = new FakeMigrationClient([identity, acquired, [], [recorded], released]);

    await expect(runMigrations(client, [first])).resolves.toEqual({
      previouslyApplied: 1,
      newlyApplied: [],
    });

    expect(client.calls.map((call) => call.statement)).not.toContain('BEGIN');
  });

  it('rejects the application database role', async () => {
    const client = new FakeMigrationClient([[{ username: 'knowledge_app' }]]);

    await expect(runMigrations(client, [first])).rejects.toMatchObject({
      code: 'MIGRATION_ROLE_FORBIDDEN',
    });

    expect(client.calls).toHaveLength(1);
  });

  it('rejects execution when another runner holds the lock', async () => {
    const client = new FakeMigrationClient([identity, [{ acquired: false }]]);

    await expect(runMigrations(client, [first])).rejects.toMatchObject({
      code: 'MIGRATION_LOCK_UNAVAILABLE',
    });

    expect(client.calls).toHaveLength(2);
  });

  it('releases the lock when migration history is invalid', async () => {
    const client = new FakeMigrationClient([
      identity,
      acquired,
      [],
      [{ ...recorded, checksum: 'c'.repeat(64) }],
      released,
    ]);

    await expect(runMigrations(client, [first])).rejects.toMatchObject({
      code: 'MIGRATION_HISTORY_MISMATCH',
    });

    expect(client.calls.at(-1)?.statement).toContain('pg_advisory_unlock');
  });

  it('rolls back a failed SQL migration', async () => {
    const failure = Object.assign(new Error('private SQL error details'), { code: '23505' });

    const client = new FakeMigrationClient([identity, acquired, [], [], [], failure, [], released]);

    await expect(runMigrations(client, [first])).rejects.toMatchObject({
      code: 'MIGRATION_EXECUTION_FAILED',
      migration: first.filename,
      sqlState: '23505',
    });

    const statements = client.calls.map((call) => call.statement);

    expect(statements).toContain('ROLLBACK');
    expect(statements).not.toContain('COMMIT');
  });

  it('rolls back when recording migration history fails', async () => {
    const client = new FakeMigrationClient([
      identity,
      acquired,
      [],
      [],
      [],
      [],
      new Error('history insert failed'),
      [],
      released,
    ]);

    await expect(runMigrations(client, [first])).rejects.toMatchObject({
      code: 'MIGRATION_EXECUTION_FAILED',
      migration: first.filename,
    });

    expect(client.calls.map((call) => call.statement)).toContain('ROLLBACK');
  });

  it('preserves the migration failure when rollback also fails', async () => {
    const client = new FakeMigrationClient([
      identity,
      acquired,
      [],
      [],
      [],
      new Error('SQL failed'),
      new Error('rollback failed'),
      released,
    ]);

    await expect(runMigrations(client, [first])).rejects.toMatchObject({
      code: 'MIGRATION_EXECUTION_FAILED',
      migration: first.filename,
    });
  });

  it('reports unsuccessful lock release', async () => {
    const client = new FakeMigrationClient([
      identity,
      acquired,
      [],
      [recorded],
      [{ released: false }],
    ]);

    await expect(runMigrations(client, [first])).rejects.toMatchObject({
      code: 'MIGRATION_LOCK_RELEASE_FAILED',
    });
  });
});
