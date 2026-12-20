import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

export interface MigrationFile {
  version: number;
  filename: string;
  checksum: string;
  sql: string;
}

const migrationFilenamePattern = /^(\d{4})_[a-z][a-z0-9_]*\.sql$/u;

export async function loadMigrationFiles(directory: string): Promise<MigrationFile[]> {
  const entries = await readdir(directory, {
    withFileTypes: true,
  });

  const migrations: MigrationFile[] = [];

  for (const entry of entries) {
    if (!entry.name.endsWith('.sql')) {
      continue;
    }

    const match = migrationFilenamePattern.exec(entry.name);
    const version = match?.[1];

    if (!version || !entry.isFile()) {
      throw new Error(`Invalid migration file: ${entry.name}`);
    }

    const contents = await readFile(join(directory, entry.name));

    const sql = new TextDecoder('utf-8', {
      fatal: true,
    }).decode(contents);

    if (sql.trim().length === 0) {
      throw new Error(`Migration file is empty: ${entry.name}`);
    }

    migrations.push({
      version: Number(version),
      filename: entry.name,
      checksum: createHash('sha256').update(contents).digest('hex'),
      sql,
    });
  }

  if (migrations.length === 0) {
    throw new Error('No SQL migrations found');
  }

  migrations.sort((first, second) => first.version - second.version);

  for (const [index, migration] of migrations.entries()) {
    if (migration.version !== index + 1) {
      throw new Error('Migration versions must be unique and consecutive, starting at 0001');
    }
  }

  return migrations;
}
