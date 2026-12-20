import { describe, expect, it, vi } from 'vitest';

import type { CatalogCategoryDto } from '../../src/integrations/taans/catalog.types.js';

import type {
  SnapshotReference,
  SnapshotStorage,
} from '../../src/integrations/storage/snapshot-storage.types.js';

import type { CatalogSnapshotRepository } from '../../src/modules/knowledge/snapshots/catalog-snapshot.repository.js';

import { CatalogSnapshotService } from '../../src/modules/knowledge/snapshots/catalog-snapshot.service.js';

import type { CatalogSnapshotRecord } from '../../src/modules/knowledge/snapshots/catalog-snapshot.types.js';

const JOB_ID = '12345678-1234-4321-8765-123456789abc';

const reference: SnapshotReference = {
  key: `${JOB_ID}.json`,
  sizeBytes: 100,
  sha256: 'a'.repeat(64),
};

const record: CatalogSnapshotRecord = {
  jobId: JOB_ID,
  storageProvider: 'local',
  reference,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
};

const category: CatalogCategoryDto = {
  sourceSystem: 'taans',
  entityType: 'category',
  externalId: '123456789abcdef123456789',
  sourceUpdatedAt: '2026-01-01T00:00:00.000Z',
  status: 'active',
  knowledge: {
    name: 'Clothing',
    slug: 'clothing',
    description: 'Fashion and clothing products',
    parentCategories: [],
    level: 0,
  },
};

function createFixture() {
  const put = vi.fn<SnapshotStorage['put']>().mockResolvedValue(reference);

  const get = vi.fn<SnapshotStorage['get']>().mockResolvedValue(Buffer.from('snapshot'));

  const create = vi.fn<CatalogSnapshotRepository['create']>().mockResolvedValue(record);

  const findByJobId = vi.fn<CatalogSnapshotRepository['findByJobId']>().mockResolvedValue(record);

  const service = new CatalogSnapshotService({ put, get }, { create, findByJobId });

  return {
    service,
    put,
    get,
    create,
    findByJobId,
  };
}

describe('Catalogue snapshot service', () => {
  it('captures normalized catalogue data', async () => {
    const fixture = createFixture();

    const result = await fixture.service.capture(JOB_ID, [category]);

    expect(result).toEqual(record);
    expect(fixture.put).toHaveBeenCalledTimes(1);

    const call = fixture.put.mock.calls[0];

    expect(call?.[0]).toBe(JOB_ID);

    const bytes = call?.[1] ?? new Uint8Array();

    const snapshot: unknown = JSON.parse(Buffer.from(bytes).toString('utf8'));

    expect(snapshot).toMatchObject({
      formatVersion: 1,
      scope: 'selected_sample',
      jobId: JOB_ID,
      sourceSystem: 'taans',
      selectedCategoryCount: 1,
      selectedProductCount: 0,
      rejectedCount: 0,
    });

    expect(fixture.create).toHaveBeenCalledWith(JOB_ID, reference);
  });

  it('does not create database references when storage fails', async () => {
    const fixture = createFixture();

    const error = new Error('Storage unavailable');

    fixture.put.mockRejectedValue(error);

    await expect(fixture.service.capture(JOB_ID, [category])).rejects.toBe(error);

    expect(fixture.create).not.toHaveBeenCalled();
  });

  it('propagates database reference creation failures', async () => {
    const fixture = createFixture();

    const error = new Error('Database unavailable');

    fixture.create.mockRejectedValue(error);

    await expect(fixture.service.capture(JOB_ID, [category])).rejects.toBe(error);

    expect(fixture.put).toHaveBeenCalledTimes(1);
  });

  it('rejects invalid job identifiers before storage', async () => {
    const fixture = createFixture();

    await expect(fixture.service.capture('invalid', [category])).rejects.toThrow();

    expect(fixture.put).not.toHaveBeenCalled();
    expect(fixture.create).not.toHaveBeenCalled();
  });

  it('reads verified snapshot bytes using the stored reference', async () => {
    const fixture = createFixture();

    const result = await fixture.service.readVerified(JOB_ID);

    expect(result).toEqual({
      record,
      bytes: Buffer.from('snapshot'),
    });

    expect(fixture.findByJobId).toHaveBeenCalledWith(JOB_ID);

    expect(fixture.get).toHaveBeenCalledWith(reference);
  });

  it('returns null when a snapshot reference does not exist', async () => {
    const fixture = createFixture();

    fixture.findByJobId.mockResolvedValue(null);

    await expect(fixture.service.readVerified(JOB_ID)).resolves.toBeNull();

    expect(fixture.get).not.toHaveBeenCalled();
  });

  it('rejects missing files for existing snapshot references', async () => {
    const fixture = createFixture();

    fixture.get.mockResolvedValue(null);

    await expect(fixture.service.readVerified(JOB_ID)).rejects.toMatchObject({
      code: 'CATALOG_SNAPSHOT_MISSING',
      statusCode: 500,
    });
  });

  it('propagates snapshot integrity failures', async () => {
    const fixture = createFixture();

    const error = new Error('Snapshot integrity failed');

    fixture.get.mockRejectedValue(error);

    await expect(fixture.service.readVerified(JOB_ID)).rejects.toBe(error);
  });
});
