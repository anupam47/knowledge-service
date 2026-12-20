import { describe, expect, it } from 'vitest';

import type {
  CatalogCategoryDto,
  CatalogProductDto,
} from '../../src/integrations/taans/catalog.types.js';

import {
  buildCatalogSnapshot,
  serializeCatalogSnapshot,
} from '../../src/modules/knowledge/snapshots/catalog-snapshot.builder.js';

const JOB_ID = '11111111-1111-4111-8111-111111111111';

const TIMESTAMP = '2026-01-01T10:00:00.000Z';

const EXTERNAL_ID = 'aaaaaaaaaaaaaaaaaaaaaaaa';

function createProduct(): CatalogProductDto {
  return {
    sourceSystem: 'taans',
    entityType: 'product',
    externalId: EXTERNAL_ID,
    sourceUpdatedAt: TIMESTAMP,
    status: 'active',

    knowledge: {
      name: 'Cotton T-shirt',
      slug: 'cotton-t-shirt',
      description: 'Cotton fabric',
      shortDescription: null,
      brand: null,
      category: null,
      subCategoryIds: [],
      tags: [],

      attributes: {
        colors: ['Blue'],
        sizes: ['M'],
        materials: ['Cotton'],
      },

      variantOptions: [],
    },

    commerce: {
      price: 987654321,
      salePrice: 789,
      currency: 'INR',
      stock: 40,
      variants: [],
    },
  };
}

function createCategory(): CatalogCategoryDto {
  return {
    sourceSystem: 'taans',
    entityType: 'category',
    externalId: 'bbbbbbbbbbbbbbbbbbbbbbbb',
    sourceUpdatedAt: TIMESTAMP,
    status: 'active',

    knowledge: {
      name: 'Clothing',
      slug: 'clothing',
      description: 'Everyday clothing',
      parentCategories: [],
      level: 0,
    },
  };
}

describe('Catalogue snapshot builder', () => {
  it('creates a versioned bounded catalogue snapshot', () => {
    const snapshot = buildCatalogSnapshot(
      JOB_ID,
      [createProduct(), createCategory()],
      new Date(TIMESTAMP),
    );

    expect(snapshot).toMatchObject({
      formatVersion: 1,
      scope: 'selected_sample',
      jobId: JOB_ID,
      sourceSystem: 'taans',
      capturedAt: TIMESTAMP,
      selectedProductCount: 1,
      selectedCategoryCount: 1,
      rejectedCount: 0,
    });

    expect(snapshot.records).toHaveLength(2);
  });

  it('preserves normalized knowledge and provenance', () => {
    const snapshot = buildCatalogSnapshot(JOB_ID, [createProduct()]);

    const record = snapshot.records[0];

    expect(record?.source).toEqual({
      sourceSystem: 'taans',
      entityType: 'product',
      externalId: EXTERNAL_ID,
      status: 'active',
      sourceUpdatedAt: TIMESTAMP,
    });

    expect(record?.title).toBe('Cotton T-shirt');

    expect(record?.contentHash).toMatch(/^[0-9a-f]{64}$/u);

    expect(record?.metadata.sourceRef).toBe(`taans:product:${EXTERNAL_ID}`);
  });

  it('excludes mutable commerce and unknown confidential data', () => {
    const product = {
      ...createProduct(),
      costPrice: 'private-cost-marker',
      adminNote: 'private-admin-marker',
    };

    const snapshot = buildCatalogSnapshot(JOB_ID, [product]);

    const serialized = JSON.stringify(snapshot);

    expect(serialized).not.toContain('private-cost-marker');

    expect(serialized).not.toContain('private-admin-marker');

    expect(serialized).not.toContain('987654321');

    expect(snapshot.records[0]).not.toHaveProperty('commerce');

    expect(snapshot.records[0]?.metadata).not.toHaveProperty('stock');
  });

  it('keeps product and category identities distinct', () => {
    const category = createCategory();

    category.externalId = EXTERNAL_ID;

    const snapshot = buildCatalogSnapshot(JOB_ID, [createProduct(), category]);

    expect(snapshot.records).toHaveLength(2);

    expect(snapshot.records[0]?.metadata.sourceRef).not.toEqual(
      snapshot.records[1]?.metadata.sourceRef,
    );
  });

  it('counts malformed records without storing their content', () => {
    const invalid = createProduct();

    invalid.externalId = 'invalid-id';
    invalid.knowledge.description = 'malformed-record-marker';

    const snapshot = buildCatalogSnapshot(JOB_ID, [invalid, createCategory()]);

    expect(snapshot.selectedProductCount).toBe(1);

    expect(snapshot.selectedCategoryCount).toBe(1);

    expect(snapshot.rejectedCount).toBe(1);

    expect(snapshot.records).toHaveLength(1);

    expect(JSON.stringify(snapshot)).not.toContain('malformed-record-marker');
  });

  it('rejects duplicate source identities', () => {
    expect(() => buildCatalogSnapshot(JOB_ID, [createProduct(), createProduct()])).toThrow(
      'Invalid catalogue snapshot',
    );
  });

  it('allows a verified empty catalogue snapshot', () => {
    const snapshot = buildCatalogSnapshot(JOB_ID, []);

    expect(snapshot.records).toEqual([]);

    expect(snapshot.selectedProductCount).toBe(0);

    expect(snapshot.selectedCategoryCount).toBe(0);

    expect(snapshot.rejectedCount).toBe(0);
  });

  it('rejects an invalid job identifier', () => {
    expect(() => buildCatalogSnapshot('../invalid', [createProduct()])).toThrow(
      'Invalid catalogue snapshot',
    );
  });

  it('rejects an invalid capture time', () => {
    expect(() => buildCatalogSnapshot(JOB_ID, [createProduct()], new Date('invalid-date'))).toThrow(
      'Invalid catalogue snapshot',
    );
  });

  it('rejects an oversized selected sample', () => {
    const records = Array.from({ length: 101 }, () => createProduct());

    expect(() => buildCatalogSnapshot(JOB_ID, records)).toThrow('Invalid catalogue snapshot');
  });

  it('serializes the snapshot as UTF-8 JSON', () => {
    const snapshot = buildCatalogSnapshot(
      JOB_ID,
      [createProduct(), createCategory()],
      new Date(TIMESTAMP),
    );

    const bytes = serializeCatalogSnapshot(snapshot);

    const parsed: unknown = JSON.parse(bytes.toString('utf8'));

    expect(parsed).toEqual(snapshot);

    expect(serializeCatalogSnapshot(snapshot)).toEqual(bytes);
  });
});
