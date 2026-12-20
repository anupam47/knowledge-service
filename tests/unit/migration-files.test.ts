import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { loadMigrationFiles } from '../../src/integrations/postgres/migrations/migration-files.js';

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'knowledge-migrations-'));
});

afterEach(async () => {
  await rm(directory, {
    recursive: true,
    force: true,
  });
});

describe('SQL migration file loader', () => {
  it('loads migrations in version order', async () => {
    await writeFile(join(directory, '0002_second.sql'), 'SELECT 2;');

    await writeFile(join(directory, '0001_first.sql'), 'SELECT 1;');

    const migrations = await loadMigrationFiles(directory);

    expect(migrations.map((migration) => migration.version)).toEqual([1, 2]);

    expect(migrations[0]?.filename).toBe('0001_first.sql');
    expect(migrations[1]?.sql).toBe('SELECT 2;');
  });

  it('calculates a SHA-256 checksum from the original file bytes', async () => {
    const contents = 'SELECT 1;\n';

    await writeFile(join(directory, '0001_first.sql'), contents);

    const migrations = await loadMigrationFiles(directory);

    const expectedChecksum = createHash('sha256').update(contents).digest('hex');

    expect(migrations[0]?.checksum).toBe(expectedChecksum);
  });

  it('detects modifications to migration contents', async () => {
    const filename = join(directory, '0001_first.sql');

    await writeFile(filename, 'SELECT 1;');

    const first = await loadMigrationFiles(directory);

    await writeFile(filename, 'SELECT 2;');

    const second = await loadMigrationFiles(directory);

    expect(first[0]?.checksum).not.toBe(second[0]?.checksum);
  });

  it('ignores non-SQL files', async () => {
    await writeFile(join(directory, 'README.md'), 'Migration documentation');

    await writeFile(join(directory, '0001_first.sql'), 'SELECT 1;');

    await expect(loadMigrationFiles(directory)).resolves.toHaveLength(1);
  });

  it('rejects an empty migration directory', async () => {
    await expect(loadMigrationFiles(directory)).rejects.toThrow('No SQL migrations found');
  });

  it('rejects invalid migration filenames', async () => {
    await writeFile(join(directory, 'invalid.sql'), 'SELECT 1;');

    await expect(loadMigrationFiles(directory)).rejects.toThrow('Invalid migration file');
  });

  it('rejects duplicate migration versions', async () => {
    await writeFile(join(directory, '0001_first.sql'), 'SELECT 1;');

    await writeFile(join(directory, '0001_duplicate.sql'), 'SELECT 2;');

    await expect(loadMigrationFiles(directory)).rejects.toThrow(
      'Migration versions must be unique and consecutive',
    );
  });

  it('rejects missing migration versions', async () => {
    await writeFile(join(directory, '0001_first.sql'), 'SELECT 1;');

    await writeFile(join(directory, '0003_third.sql'), 'SELECT 3;');

    await expect(loadMigrationFiles(directory)).rejects.toThrow(
      'Migration versions must be unique and consecutive',
    );
  });

  it('rejects versions that do not start at 0001', async () => {
    await writeFile(join(directory, '0002_second.sql'), 'SELECT 2;');

    await expect(loadMigrationFiles(directory)).rejects.toThrow(
      'Migration versions must be unique and consecutive',
    );
  });

  it('rejects empty SQL files', async () => {
    await writeFile(join(directory, '0001_first.sql'), ' \n ');

    await expect(loadMigrationFiles(directory)).rejects.toThrow('Migration file is empty');
  });

  it('rejects symbolic links as migration files', async () => {
    const source = join(directory, 'source.txt');

    await writeFile(source, 'SELECT 1;');

    await symlink(source, join(directory, '0001_first.sql'));

    await expect(loadMigrationFiles(directory)).rejects.toThrow('Invalid migration file');
  });

  it('rejects directories named as migration files', async () => {
    await mkdir(join(directory, '0001_first.sql'));

    await expect(loadMigrationFiles(directory)).rejects.toThrow('Invalid migration file');
  });

  it('rejects invalid UTF-8 migration content', async () => {
    await writeFile(join(directory, '0001_first.sql'), Buffer.from([0xff, 0xfe]));

    await expect(loadMigrationFiles(directory)).rejects.toThrow();
  });
});
