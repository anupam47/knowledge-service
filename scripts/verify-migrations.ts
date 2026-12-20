import assert from 'node:assert/strict';
import { AssertionError } from 'node:assert';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parse } from 'dotenv';
import { Client, type ClientConfig } from 'pg';

import {
  MigrationError,
  runMigrations,
} from '../src/integrations/postgres/migrations/migration-engine.js';

import type { MigrationFile } from '../src/integrations/postgres/migrations/migration-files.js';

const testDatabase = `knowledge_migration_test_${randomBytes(8).toString('hex')}`;

function requirePassword(values: Record<string, string | undefined>, name: string): string {
  const password = values[name];

  if (!password || !/^[a-f0-9]{48}$/u.test(password)) {
    throw new Error('Invalid local PostgreSQL credentials');
  }

  return password;
}

function migration(version: number, name: string, sql: string): MigrationFile {
  return {
    version,
    filename: `${String(version).padStart(4, '0')}_${name}.sql`,
    checksum: createHash('sha256').update(sql).digest('hex'),
    sql,
  };
}

async function withClient<T>(
  config: ClientConfig,
  task: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client(config);

  client.on('error', () => {
    console.error('Verification database connection failed');
    process.exitCode = 1;
  });

  try {
    await client.connect();
    return await task(client);
  } finally {
    await client.end();
  }
}

async function main(): Promise<void> {
  const env =
    process.env.MIGRATION_VERIFICATION_USE_ENV === 'true'
      ? process.env
      : parse(readFileSync('.env.docker'));

  const baseConfig: ClientConfig = {
    host: '127.0.0.1',
    port: 5433,
    ssl: false,
    connectionTimeoutMillis: 5000,
    statement_timeout: 10000,
    query_timeout: 15000,
    application_name: 'knowledge-migration-verification',
  };

  const adminConfig: ClientConfig = {
    ...baseConfig,
    database: 'postgres',
    user: 'knowledge_admin',
    password: requirePassword(env, 'KNOWLEDGE_POSTGRES_PASSWORD'),
  };

  const migratorConfig: ClientConfig = {
    ...baseConfig,
    database: testDatabase,
    user: 'knowledge_migrator',
    password: requirePassword(env, 'KNOWLEDGE_MIGRATOR_PASSWORD'),
  };

  const appConfig: ClientConfig = {
    ...baseConfig,
    database: testDatabase,
    user: 'knowledge_app',
    password: requirePassword(env, 'KNOWLEDGE_APP_PASSWORD'),
  };

  await withClient(adminConfig, async (admin) => {
    await admin.query(`CREATE DATABASE "${testDatabase}" OWNER knowledge_admin TEMPLATE template0`);

    console.log('Isolated test database created:', testDatabase);

    try {
      await admin.query(`REVOKE ALL ON DATABASE "${testDatabase}" FROM PUBLIC`);

      await admin.query(
        `GRANT CONNECT ON DATABASE "${testDatabase}"
         TO knowledge_migrator, knowledge_app`,
      );

      await withClient(
        {
          ...adminConfig,
          database: testDatabase,
        },
        async (bootstrap) => {
          await bootstrap.query(`
            CREATE SCHEMA knowledge
              AUTHORIZATION knowledge_migrator;

            CREATE SCHEMA knowledge_migrations
              AUTHORIZATION knowledge_migrator;

            GRANT USAGE ON SCHEMA knowledge
              TO knowledge_app;
          `);
        },
      );

      const first = migration(
        1,
        'create_probe',
        `
          CREATE TABLE knowledge.migration_probe (
            id INTEGER PRIMARY KEY
          );
        `,
      );

      const broken = migration(
        2,
        'rollback_probe',
        `
          CREATE TABLE knowledge.rollback_probe (
            id INTEGER PRIMARY KEY
          );

          INSERT INTO knowledge.rollback_probe (id)
          VALUES (1), (1);
        `,
      );

      const corrected = migration(
        2,
        'rollback_probe',
        `
          CREATE TABLE knowledge.rollback_probe (
            id INTEGER PRIMARY KEY
          );

          INSERT INTO knowledge.rollback_probe (id)
          VALUES (1);
        `,
      );

      await withClient(migratorConfig, async (client) => {
        // 1. First migration

        const initial = await runMigrations(client, [first]);

        assert.deepEqual(initial, {
          previouslyApplied: 0,
          newlyApplied: [first.filename],
        });

        console.log('PASS: First migration applied');

        // 2. Idempotent rerun

        const repeated = await runMigrations(client, [first]);

        assert.deepEqual(repeated, {
          previouslyApplied: 1,
          newlyApplied: [],
        });

        console.log('PASS: Applied migration skipped');

        // 3. Checksum modification

        const tampered = migration(1, 'create_probe', 'SELECT 999;');

        await assert.rejects(runMigrations(client, [tampered]), {
          code: 'MIGRATION_HISTORY_MISMATCH',
        });

        console.log('PASS: Modified checksum rejected');

        // 4. Transaction rollback

        await assert.rejects(runMigrations(client, [first, broken]), {
          code: 'MIGRATION_EXECUTION_FAILED',
          migration: broken.filename,
          sqlState: '23505',
        });

        const rollback = await client.query<{
          table_name: string | null;
          migration_count: number;
        }>(`
          SELECT
            to_regclass('knowledge.rollback_probe')::text
              AS table_name,
            (
              SELECT COUNT(*)::integer
              FROM knowledge_migrations.schema_migrations
            ) AS migration_count
        `);

        assert.deepEqual(rollback.rows[0], {
          table_name: null,
          migration_count: 1,
        });

        console.log('PASS: Failed migration rolled back');

        // 5. Concurrent migration protection

        await withClient(migratorConfig, async (holder) => {
          const lock = await holder.query<{
            acquired: boolean;
          }>(
            `SELECT pg_try_advisory_lock(
              $1::integer, $2::integer
            ) AS acquired`,
            [197926, 401],
          );

          assert.equal(lock.rows[0]?.acquired, true);

          await assert.rejects(runMigrations(client, [first, corrected]), {
            code: 'MIGRATION_LOCK_UNAVAILABLE',
          });
        });

        console.log('PASS: Concurrent migration blocked');

        // 6. Recover from a failed migration

        const recovered = await runMigrations(client, [first, corrected]);

        assert.deepEqual(recovered, {
          previouslyApplied: 1,
          newlyApplied: [corrected.filename],
        });

        const history = await client.query<{
          version: number;
          filename: string;
          checksum: string;
        }>(`
          SELECT version, filename, checksum
          FROM knowledge_migrations.schema_migrations
          ORDER BY version
        `);

        assert.deepEqual(history.rows, [
          {
            version: first.version,
            filename: first.filename,
            checksum: first.checksum,
          },
          {
            version: corrected.version,
            filename: corrected.filename,
            checksum: corrected.checksum,
          },
        ]);

        console.log('PASS: Corrected migration applied');
      });

      // 7. Verify application role cannot run migrations

      await withClient(appConfig, async (appClient) => {
        await assert.rejects(runMigrations(appClient, [first, corrected]), {
          code: 'MIGRATION_ROLE_FORBIDDEN',
        });
      });

      console.log('PASS: Application role rejected');
      console.log('All 7 migration verification scenarios passed');
    } finally {
      try {
        await admin.query(`DROP DATABASE "${testDatabase}"`);

        console.log('Isolated test database removed');
      } catch {
        console.error('Test database cleanup failed', {
          database: testDatabase,
        });

        process.exitCode = 1;
      }
    }
  });
}

void main().catch((error: unknown) => {
  if (error instanceof AssertionError) {
    console.error('Verification assertion failed', {
      message: error.message,
    });
  } else if (error instanceof MigrationError) {
    console.error('Migration verification failed', {
      code: error.code,
      migration: error.migration,
      sqlState: error.sqlState,
    });
  } else {
    console.error('Unexpected migration verification failure');
  }

  process.exitCode = 1;
});
