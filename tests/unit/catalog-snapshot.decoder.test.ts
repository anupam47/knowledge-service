import { describe, expect, it } from 'vitest';

import { decodeCatalogSnapshot } from '../../src/modules/knowledge/snapshots/catalog-snapshot.decoder.js';

import { buildCatalogSnapshot } from '../../src/modules/knowledge/snapshots/catalog-snapshot.builder.js';

const JOB_ID = '11111111-1111-4111-8111-111111111111';

function createSnapshot() {
  return buildCatalogSnapshot(JOB_ID, [
    {
      sourceSystem: 'taans',
      entityType: 'category',
      externalId: 'a'.repeat(24),
      sourceUpdatedAt: '2026-01-01T10:00:00.000Z',
      status: 'active',
      knowledge: {
        name: 'Clothing',
        slug: 'clothing',
        description: 'Summer collection',
        parentCategories: [],
        level: 0,
      },
    },
  ]);
}

function encode(value: unknown): Buffer {
  return Buffer.from(JSON.stringify(value));
}

describe('Catalogue snapshot decoder', () => {
  it('restores normalized documents with source timestamps', () => {
    const snapshot = createSnapshot();

    const result = decodeCatalogSnapshot(encode(snapshot), JOB_ID);

    expect(result.documents).toHaveLength(1);
    expect(result.categoryCount).toBe(1);
    expect(result.productCount).toBe(0);

    expect(result.documents[0]?.contentHash).toBe(snapshot.records[0]?.contentHash);

    expect(result.documents[0]?.source.sourceUpdatedAt).toBeInstanceOf(Date);
  });

  it('rejects malformed snapshot JSON', () => {
    expect(() => decodeCatalogSnapshot(Buffer.from('{invalid'), JOB_ID)).toThrow(
      'Stored catalogue snapshot is invalid',
    );
  });

  it('rejects a snapshot belonging to another job', () => {
    expect(() =>
      decodeCatalogSnapshot(encode(createSnapshot()), '22222222-2222-4222-8222-222222222222'),
    ).toThrow('Stored catalogue snapshot is invalid');
  });

  it('rejects modified document content', () => {
    const snapshot = createSnapshot();

    const record = snapshot.records[0];

    if (!record) {
      throw new Error('Missing snapshot fixture');
    }

    record.content = 'Modified content';

    expect(() => decodeCatalogSnapshot(encode(snapshot), JOB_ID)).toThrow(
      'Stored catalogue snapshot is invalid',
    );
  });

  it('rejects incorrect source provenance', () => {
    const snapshot = createSnapshot();

    const record = snapshot.records[0];

    if (!record) {
      throw new Error('Missing snapshot fixture');
    }

    record.source.externalId = 'b'.repeat(24);

    expect(() => decodeCatalogSnapshot(encode(snapshot), JOB_ID)).toThrow(
      'Stored catalogue snapshot is invalid',
    );
  });

  it('rejects inconsistent selection counts', () => {
    const snapshot = createSnapshot();

    snapshot.selectedCategoryCount = 2;

    expect(() => decodeCatalogSnapshot(encode(snapshot), JOB_ID)).toThrow(
      'Stored catalogue snapshot is invalid',
    );
  });

  it('rejects duplicate source identities', () => {
    const snapshot = createSnapshot();

    const record = snapshot.records[0];

    if (!record) {
      throw new Error('Missing snapshot fixture');
    }

    snapshot.records.push(record);
    snapshot.selectedCategoryCount = 2;

    expect(() => decodeCatalogSnapshot(encode(snapshot), JOB_ID)).toThrow(
      'Stored catalogue snapshot is invalid',
    );
  });

  it('preserves rejected record counts', () => {
    const snapshot = createSnapshot();

    snapshot.selectedCategoryCount = 2;
    snapshot.rejectedCount = 1;

    const result = decodeCatalogSnapshot(encode(snapshot), JOB_ID);

    expect(result.documents).toHaveLength(1);
    expect(result.rejectedCount).toBe(1);
  });
});
