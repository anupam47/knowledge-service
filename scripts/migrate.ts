import { resolve } from 'node:path';
import { config as loadDotEnv } from 'dotenv';
import { Client } from 'pg';

import { EnvironmentError } from '../src/config/env.js';
import { parsePostgresEnv } from '../src/config/postgres-env.js';

import { loadMigrationFiles } from '../src/integrations/postgres/migrations/migration-files.js';

import {
  MigrationError,
  runMigrations,
} from '../src/integrations/postgres/migrations/migration-engine.js';

async function main(): Promise<void> {
  loadDotEnv({
    path: process.env.MIGRATION_ENV_FILE ?? '.env.migrations.development',
    quiet: true,
  });

  const nodeEnv = process.env.NODE_ENV ?? 'development';

  if (nodeEnv !== 'development' && nodeEnv !== 'test' && nodeEnv !== 'production') {
    throw new EnvironmentError(['NODE_ENV']);
  }

  const config = parsePostgresEnv(
    {
      DATABASE_URL: process.env.MIGRATION_DATABASE_URL,
      DATABASE_SSL_MODE: process.env.MIGRATION_DATABASE_SSL_MODE,
      DATABASE_CONNECTION_TIMEOUT_MS: process.env.MIGRATION_CONNECTION_TIMEOUT_MS,
      DATABASE_STATEMENT_TIMEOUT_MS: process.env.MIGRATION_STATEMENT_TIMEOUT_MS ?? '120000',
    },
    nodeEnv,
  );

  const migrations = await loadMigrationFiles(resolve('db', 'migrations'));

  const client = new Client({
    connectionString: config.DATABASE_URL,

    ssl: config.DATABASE_SSL_MODE === 'verify-full' ? { rejectUnauthorized: true } : false,

    connectionTimeoutMillis: config.DATABASE_CONNECTION_TIMEOUT_MS,

    statement_timeout: config.DATABASE_STATEMENT_TIMEOUT_MS,

    query_timeout: config.DATABASE_STATEMENT_TIMEOUT_MS + config.DATABASE_CONNECTION_TIMEOUT_MS,

    application_name: 'knowledge-service-migrator',
  });

  client.on('error', () => {
    console.error('Migration database connection failed');
    process.exitCode = 1;
  });

  try {
    await client.connect();

    const summary = await runMigrations(client, migrations);

    console.log('Migration execution completed');
    console.log(summary);
  } finally {
    try {
      await client.end();
    } catch {
      console.error('Migration database shutdown failed');
      process.exitCode = 1;
    }
  }
}

void main().catch((error: unknown) => {
  if (error instanceof EnvironmentError) {
    console.error('Invalid migration configuration', {
      fields: error.fields,
    });
  } else if (error instanceof MigrationError) {
    console.error('Migration failed', {
      code: error.code,
      migration: error.migration,
      sqlState: error.sqlState,
    });
  } else {
    console.error('Unexpected migration failure');
  }

  process.exitCode = 1;
});
