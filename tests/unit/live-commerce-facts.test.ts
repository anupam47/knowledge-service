import { describe, expect, it, vi } from 'vitest';

import type { CatalogClient } from '../../src/integrations/taans/catalog.client.js';

import type {
  CatalogProductDto,
  CatalogProductPageDto,
} from '../../src/integrations/taans/catalog.types.js';

import type { RagEvidence } from '../../src/modules/knowledge/rag/grounded-prompt.builder.js';

import { readLiveCommerceFacts } from '../../src/modules/knowledge/rag/live-commerce-facts.js';

import { AppError } from '../../src/shared/errors/app-error.js';

const PRODUCT_ID = 'a'.repeat(24);
const OTHER_ID = 'b'.repeat(24);
const MISSING_ID = 'c'.repeat(24);

function createEvidence(
  externalId: string,
  entityType: 'product' | 'category' = 'product',
): RagEvidence {
  return {
    citationId: 'E1',

    chunk: {
      chunkId: '20000000-0000-4000-8000-000000000001',
      documentId: '10000000-0000-4000-8000-000000000001',
      sourceId: '40000000-0000-4000-8000-000000000001',
      sourceSystem: 'taans',
      entityType,
      externalId,
      title: 'Verification source',
      chunkIndex: 0,
      content: 'Synthetic catalogue evidence.',
      cosineDistance: 0.2,
      cosineSimilarity: 0.8,
    },
  };
}

function createProduct(externalId: string): CatalogProductDto {
  return {
    sourceSystem: 'taans',
    entityType: 'product',
    externalId,
    sourceUpdatedAt: '2026-01-01T10:00:00.000Z',
    status: 'active',

    knowledge: {
      name: 'Cotton Shirt',
      slug: `test-${externalId}`,
      description: 'Cotton clothing',
      shortDescription: null,
      brand: null,
      category: null,
      subCategoryIds: [],
      tags: [],

      attributes: {
        colors: [],
        sizes: [],
        materials: [],
      },

      variantOptions: [],
    },

    commerce: {
      price: 999,
      salePrice: 799,
      currency: 'INR',
      stock: 12,
      variants: [],
    },
  };
}

function createPage(items: CatalogProductDto[]): CatalogProductPageDto {
  return {
    page: 1,
    pageSize: 100,
    totalProducts: items.length,
    totalPages: items.length === 0 ? 0 : 1,
    count: items.length,
    items,
  };
}

function createCatalog(items: CatalogProductDto[]) {
  const getProductsPage = vi
    .fn<CatalogClient['getProductsPage']>()
    .mockResolvedValue(createPage(items));

  return { getProductsPage };
}

describe('Live commerce facts', () => {
  it('skips product lookup for category-only evidence', async () => {
    const catalog = createCatalog([]);

    await expect(
      readLiveCommerceFacts(catalog, [createEvidence(PRODUCT_ID, 'category')]),
    ).resolves.toEqual({
      facts: [],
      unavailableProductIds: [],
    });

    expect(catalog.getProductsPage).not.toHaveBeenCalled();
  });

  it('returns live facts only for matching product identities', async () => {
    const catalog = createCatalog([createProduct(PRODUCT_ID), createProduct(OTHER_ID)]);

    const result = await readLiveCommerceFacts(catalog, [
      createEvidence(PRODUCT_ID),
      createEvidence(MISSING_ID),
    ]);

    expect(result.facts).toHaveLength(1);

    expect(result.facts[0]).toMatchObject({
      externalId: PRODUCT_ID,
      price: 999,
      salePrice: 799,
      currency: 'INR',
      stock: 12,
      sourceUpdatedAt: '2026-01-01T10:00:00.000Z',
    });

    expect(Number.isFinite(Date.parse(result.facts[0]?.verifiedAt ?? ''))).toBe(true);

    expect(result.unavailableProductIds).toEqual([MISSING_ID]);

    expect(catalog.getProductsPage).toHaveBeenCalledWith(1, 100);

    expect(catalog.getProductsPage).toHaveBeenCalledTimes(1);
  });

  it('deduplicates product identities from repeated evidence', async () => {
    const catalog = createCatalog([createProduct(PRODUCT_ID)]);

    const result = await readLiveCommerceFacts(catalog, [
      createEvidence(PRODUCT_ID),
      createEvidence(PRODUCT_ID),
    ]);

    expect(result.facts).toHaveLength(1);

    expect(catalog.getProductsPage).toHaveBeenCalledTimes(1);
  });

  it('preserves unknown commerce values', async () => {
    const product = createProduct(PRODUCT_ID);

    product.commerce.salePrice = null;
    product.commerce.currency = null;
    product.commerce.stock = null;

    const result = await readLiveCommerceFacts(createCatalog([product]), [
      createEvidence(PRODUCT_ID),
    ]);

    expect(result.facts[0]).toMatchObject({
      salePrice: null,
      currency: null,
      stock: null,
    });
  });

  it('rejects ambiguous duplicate product records', async () => {
    const catalog = createCatalog([createProduct(PRODUCT_ID), createProduct(PRODUCT_ID)]);

    await expect(readLiveCommerceFacts(catalog, [createEvidence(PRODUCT_ID)])).resolves.toEqual({
      facts: [],
      unavailableProductIds: [PRODUCT_ID],
    });
  });

  it('returns unavailable facts when Taans is unavailable', async () => {
    const catalog = createCatalog([]);

    catalog.getProductsPage.mockRejectedValue(
      new AppError('CATALOG_SERVICE_UNAVAILABLE', 503, 'Catalogue unavailable'),
    );

    await expect(readLiveCommerceFacts(catalog, [createEvidence(PRODUCT_ID)])).resolves.toEqual({
      facts: [],
      unavailableProductIds: [PRODUCT_ID],
    });
  });

  it('propagates unexpected implementation errors', async () => {
    const catalog = createCatalog([]);

    const failure = new Error('Unexpected failure');

    catalog.getProductsPage.mockRejectedValue(failure);

    await expect(readLiveCommerceFacts(catalog, [createEvidence(PRODUCT_ID)])).rejects.toBe(
      failure,
    );
  });
});
