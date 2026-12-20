import { describe, expect, it } from 'vitest';

import type {
  CatalogEntityDto,
  CatalogProductDto,
  CatalogCategoryDto,
} from '../../src/integrations/taans/catalog.types.js';

import type { KnowledgeDocument } from '../../src/modules/knowledge/documents/document.types.js';

import type { KnowledgeSource } from '../../src/modules/knowledge/sources/source.types.js';

import { normalizeCatalogDocument } from '../../src/modules/knowledge/ingestion/catalog-document.normalizer.js';

import { buildDocumentChunks } from '../../src/modules/knowledge/chunks/document-chunk.builder.js';

const PRODUCT_EXTERNAL_ID = 'aaaaaaaaaaaaaaaaaaaaaaaa';

const CATEGORY_EXTERNAL_ID = 'bbbbbbbbbbbbbbbbbbbbbbbb';

const OTHER_CATEGORY_ID = 'cccccccccccccccccccccccc';

const PRODUCT_SOURCE_ID = '11111111-1111-4111-8111-111111111111';

const CATEGORY_SOURCE_ID = '22222222-2222-4222-8222-222222222222';

const PRODUCT_DOCUMENT_ID = '33333333-3333-4333-8333-333333333333';

const CATEGORY_DOCUMENT_ID = '44444444-4444-4444-8444-444444444444';

const NEXT_DOCUMENT_ID = '55555555-5555-4555-8555-555555555555';

const T1 = '2026-01-01T10:00:00.000Z';

const T2 = '2026-01-02T10:00:00.000Z';

const TIMESTAMP = new Date(T1);

function createProduct(categoryName: string | null = 'Clothing'): CatalogProductDto {
  return {
    sourceSystem: 'taans',

    entityType: 'product',

    externalId: PRODUCT_EXTERNAL_ID,

    sourceUpdatedAt: T1,

    status: 'active',

    knowledge: {
      name: 'Cotton Shirt',

      slug: 'verification-cotton-shirt',

      description: 'Comfortable breathable cotton fabric. '.repeat(10).trim(),

      shortDescription: null,

      brand: null,

      category: {
        externalId: CATEGORY_EXTERNAL_ID,

        name: categoryName,

        slug: 'clothing',
      },

      subCategoryIds: [],

      tags: ['cotton'],

      attributes: {
        colors: ['Blue'],

        sizes: ['M'],

        materials: ['Cotton'],
      },

      variantOptions: [],
    },

    commerce: {
      price: 999,

      salePrice: null,

      currency: 'INR',

      stock: 10,

      variants: [],
    },
  };
}

function createCategory(
  name = 'Clothing',

  sourceUpdatedAt = T1,
): CatalogCategoryDto {
  return {
    sourceSystem: 'taans',

    entityType: 'category',

    externalId: CATEGORY_EXTERNAL_ID,

    sourceUpdatedAt,

    status: 'active',

    knowledge: {
      name,

      slug: 'clothing',

      description: 'Catalogue clothing category',

      parentCategories: [],

      level: 0,
    },
  };
}

function materialize(
  entity: CatalogEntityDto,

  sourceId: string,

  documentId: string,

  revision = 1,
) {
  const normalized = normalizeCatalogDocument(entity);

  const source: KnowledgeSource = {
    ...normalized.source,

    id: sourceId,

    lastSyncedAt: TIMESTAMP,

    createdAt: TIMESTAMP,

    updatedAt: TIMESTAMP,
  };

  const document: KnowledgeDocument = {
    id: documentId,

    sourceId,

    revision,

    title: normalized.title,

    content: normalized.content,

    contentHash: normalized.contentHash,

    sourceUpdatedAt: normalized.source.sourceUpdatedAt,

    metadata: normalized.metadata,

    isCurrent: false,

    createdAt: TIMESTAMP,

    updatedAt: TIMESTAMP,
  };

  const chunks = buildDocumentChunks(document, source, {
    chunking: {
      strategy: 'structured',

      maxChunkBytes: 128,

      overlapBytes: 16,
    },
  });

  return {
    source,

    document,

    chunks,
  };
}

function productFixture(
  product = createProduct(),

  revision = 1,

  documentId = PRODUCT_DOCUMENT_ID,
) {
  return materialize(
    product,

    PRODUCT_SOURCE_ID,

    documentId,

    revision,
  );
}

function categoryFixture(
  category = createCategory(),

  revision = 1,

  documentId = CATEGORY_DOCUMENT_ID,
) {
  return materialize(
    category,

    CATEGORY_SOURCE_ID,

    documentId,

    revision,
  );
}

describe('Product and category evidence boundaries', () => {
  it('keeps category relationships without mixing category evidence into product chunks', () => {
    const product = productFixture();

    const category = categoryFixture();

    expect(product.chunks.length).toBeGreaterThan(1);

    for (const chunk of product.chunks) {
      expect(chunk.metadata.sourceRef).toBe(`taans:product:${PRODUCT_EXTERNAL_ID}`);

      expect(chunk.metadata.categoryId).toBe(CATEGORY_EXTERNAL_ID);

      expect(chunk.content).not.toContain('Clothing');
    }

    expect(category.document.content).toContain('Category: Clothing');

    for (const chunk of category.chunks) {
      expect(chunk.metadata.sourceRef).toBe(`taans:category:${CATEGORY_EXTERNAL_ID}`);
    }
  });

  it('preserves product chunks when a populated category is renamed', () => {
    const original = productFixture(createProduct('Clothing'));

    const renamed = productFixture(createProduct('Fashion Collection'));

    expect(renamed.document.contentHash).toBe(original.document.contentHash);

    expect(renamed.chunks).toEqual(original.chunks);

    const originalCategory = categoryFixture();

    const renamedCategory = categoryFixture(
      createCategory('Fashion Collection', T2),
      2,
      NEXT_DOCUMENT_ID,
    );

    expect(renamedCategory.document.contentHash).not.toBe(originalCategory.document.contentHash);

    expect(renamedCategory.chunks[0]?.metadata.citationRef).not.toBe(
      originalCategory.chunks[0]?.metadata.citationRef,
    );
  });

  it('preserves product knowledge when category display fields are unavailable', () => {
    const populated = productFixture(createProduct());

    const unpopulated = productFixture(createProduct(null));

    expect(unpopulated.document.contentHash).toBe(populated.document.contentHash);

    expect(unpopulated.chunks).toEqual(populated.chunks);
  });

  it('records changed category relationships in a new product revision', () => {
    const original = productFixture();

    const changed = createProduct();

    changed.sourceUpdatedAt = T2;

    changed.knowledge.category = {
      externalId: OTHER_CATEGORY_ID,

      name: 'Accessories',

      slug: 'accessories',
    };

    const updated = productFixture(
      changed,

      2,

      NEXT_DOCUMENT_ID,
    );

    expect(updated.document.contentHash).not.toBe(original.document.contentHash);

    expect(updated.document.content).toBe(original.document.content);

    for (const chunk of updated.chunks) {
      expect(chunk.metadata.categoryId).toBe(OTHER_CATEGORY_ID);

      expect(chunk.metadata.documentRevision).toBe(2);
    }

    expect(updated.chunks[0]?.metadata.citationRef).not.toBe(
      original.chunks[0]?.metadata.citationRef,
    );
  });

  it('does not invent category identity for uncategorized products', () => {
    const product = createProduct();

    product.knowledge.category = null;

    const fixture = productFixture(product);

    for (const chunk of fixture.chunks) {
      expect(chunk.metadata.categoryId).toBeNull();
    }

    expect(fixture.document.content).not.toContain('Category:');
  });

  it('rejects attempts to associate product evidence with a category source', () => {
    const product = productFixture();

    const category = categoryFixture();

    expect(() => {
      buildDocumentChunks(product.document, {
        ...category.source,

        id: product.source.id,

        externalId: product.source.externalId,
      });
    }).toThrow('Document source is invalid or unavailable');
  });
});
