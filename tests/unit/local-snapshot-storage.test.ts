import { createHash } from 'node:crypto';

import { mkdir, mkdtemp, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';

import { tmpdir } from 'node:os';

import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { LocalSnapshotStorage } from '../../src/integrations/storage/local-snapshot-storage.js';

const SNAPSHOT_ID = '11111111-1111-4111-8111-111111111111';

const content = Buffer.from('{"title":"Cotton T-shirt"}', 'utf8');

function createReference() {
  return {
    key: `${SNAPSHOT_ID}.json`,
    sizeBytes: content.byteLength,

    sha256: createHash('sha256').update(content).digest('hex'),
  };
}

describe('Local snapshot storage', () => {
  let root: string;

  let storageDirectory: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'knowledge-snapshot-'));

    storageDirectory = join(root, 'snapshots');
  });

  afterEach(async () => {
    await rm(root, {
      recursive: true,
      force: true,
    });
  });

  it('stores and reads a verified snapshot', async () => {
    const storage = new LocalSnapshotStorage(storageDirectory);

    const reference = await storage.put(SNAPSHOT_ID, content);

    expect(reference).toEqual(createReference());

    const stored = await storage.get(reference);

    expect(stored).toEqual(content);
  });

  it('creates a snapshot with private file permissions', async () => {
    const storage = new LocalSnapshotStorage(storageDirectory);

    const reference = await storage.put(SNAPSHOT_ID, content);

    const details = await stat(join(storageDirectory, reference.key));

    expect(details.mode & 0o777).toBe(0o600);
  });

  it('returns null for a missing snapshot', async () => {
    const storage = new LocalSnapshotStorage(storageDirectory);

    expect(await storage.get(createReference())).toBeNull();
  });

  it('rejects path traversal and invalid snapshot IDs', async () => {
    const storage = new LocalSnapshotStorage(storageDirectory);

    await expect(storage.put('../outside', content)).rejects.toThrow(
      'Invalid catalogue snapshot reference',
    );

    await expect(
      storage.get({
        ...createReference(),
        key: '../outside.json',
      }),
    ).rejects.toThrow('Invalid catalogue snapshot reference');
  });

  it('rejects empty and oversized snapshots', async () => {
    const storage = new LocalSnapshotStorage(storageDirectory, 10);

    await expect(storage.put(SNAPSHOT_ID, Buffer.alloc(0))).rejects.toThrow(
      'Catalogue snapshot size is not allowed',
    );

    await expect(storage.put(SNAPSHOT_ID, Buffer.alloc(11))).rejects.toThrow(
      'Catalogue snapshot size is not allowed',
    );
  });

  it('prevents overwriting an existing snapshot', async () => {
    const storage = new LocalSnapshotStorage(storageDirectory);

    const reference = await storage.put(SNAPSHOT_ID, content);

    await expect(storage.put(SNAPSHOT_ID, Buffer.from('replacement'))).rejects.toThrow(
      'Catalogue snapshot already exists',
    );

    expect(await storage.get(reference)).toEqual(content);

    expect(await readdir(storageDirectory)).toEqual([reference.key]);
  });

  it('allows only one concurrent write for the same key', async () => {
    const storage = new LocalSnapshotStorage(storageDirectory);

    const results = await Promise.allSettled([
      storage.put(SNAPSHOT_ID, content),

      storage.put(SNAPSHOT_ID, content),
    ]);

    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);

    expect(await readdir(storageDirectory)).toEqual([`${SNAPSHOT_ID}.json`]);
  });

  it('detects changed content of the same length', async () => {
    const storage = new LocalSnapshotStorage(storageDirectory);

    const reference = await storage.put(SNAPSHOT_ID, content);

    const changed = Buffer.from(content);

    changed[0] = 0;

    await writeFile(join(storageDirectory, reference.key), changed);

    await expect(storage.get(reference)).rejects.toThrow(
      'Catalogue snapshot integrity verification failed',
    );
  });

  it('detects a changed snapshot size', async () => {
    const storage = new LocalSnapshotStorage(storageDirectory);

    const reference = await storage.put(SNAPSHOT_ID, content);

    await writeFile(join(storageDirectory, reference.key), 'short');

    await expect(storage.get(reference)).rejects.toThrow(
      'Catalogue snapshot integrity verification failed',
    );
  });

  it('does not follow snapshot symbolic links', async () => {
    const storage = new LocalSnapshotStorage(storageDirectory);

    await mkdir(storageDirectory);

    const outsidePath = join(root, 'outside.json');

    await writeFile(outsidePath, content);

    const reference = createReference();

    await symlink(outsidePath, join(storageDirectory, reference.key));

    await expect(storage.get(reference)).rejects.toThrow('Catalogue snapshot could not be read');
  });

  it('rejects malformed integrity references', async () => {
    const storage = new LocalSnapshotStorage(storageDirectory);

    await expect(
      storage.get({
        ...createReference(),
        sha256: 'invalid-checksum',
      }),
    ).rejects.toThrow('Invalid catalogue snapshot reference');
  });
});
