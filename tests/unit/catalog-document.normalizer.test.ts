import { describe, expect, it } from 'vitest';

import type {
  CatalogCategoryDto,
  CatalogProductDto,
} from '../../src/integrations/taans/catalog.types.js';

import { normalizeCatalogDocument } from '../../src/modules/knowledge/ingestion/catalog-document.normalizer.js';

const PRODUCT_ID = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const CATEGORY_ID = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const PARENT_ID = 'cccccccccccccccccccccccc';

function createProduct(): CatalogProductDto {
  return {
    sourceSystem: 'taans',
    entityType: 'product',
    externalId: PRODUCT_ID,
    sourceUpdatedAt: '2026-01-01T10:00:00.000Z',
    status: 'active',

    knowledge: {
      name: '  Cotton T-shirt  ',
      slug: 'cotton-t-shirt',
      description: 'Comfortable\ncotton   fabric.',
      shortDescription: 'Everyday casual wear',
      brand: 'Example Brand',

      category: {
        externalId: CATEGORY_ID,
        name: 'Clothing',
        slug: 'clothing',
      },

      subCategoryIds: [PARENT_ID],

      tags: [' casual ', 'summer', 'casual'],

      attributes: {
        colors: ['Red', 'Blue', 'Blue'],
        sizes: ['M', 'L'],
        materials: [' Cotton ', 'Cotton'],
      },

      variantOptions: [
        { color: 'Red', size: 'M' },
        { color: 'Blue', size: 'L' },
        { color: 'Red', size: 'M' },
      ],
    },

    commerce: {
      price: 987654321,
      salePrice: 899,
      currency: 'INR',
      stock: 20,
      variants: [],
    },
  };
}

function createCategory(): CatalogCategoryDto {
  return {
    sourceSystem: 'taans',
    entityType: 'category',
    externalId: CATEGORY_ID,
    sourceUpdatedAt: '2026-01-01T11:00:00.000Z',
    status: 'active',

    knowledge: {
      name: 'Clothing',
      slug: 'clothing',
      description: 'Everyday fashion products',
      parentCategories: [
        {
          externalId: PARENT_ID,
          name: 'Fashion',
          slug: 'fashion',
        },
      ],
      level: 1,
    },
  };
}

describe('Catalogue document normalization', () => {
  it('normalizes product identity and timestamp', () => {
    const document = normalizeCatalogDocument(createProduct());

    expect(document.source).toEqual({
      sourceSystem: 'taans',
      entityType: 'product',
      externalId: PRODUCT_ID,
      status: 'active',
      sourceUpdatedAt: new Date('2026-01-01T10:00:00.000Z'),
    });

    expect(document.title).toBe('Cotton T-shirt');
  });

  it('builds searchable product content', () => {
    const document = normalizeCatalogDocument(createProduct());

    expect(document.content).toContain('Product: Cotton T-shirt');

    expect(document.content).toContain('Description: Comfortable cotton fabric.');

    expect(document.content).toContain('Brand: Example Brand');

    expect(document.content).toContain('Material: Cotton');

    expect(document.content).toContain('Variant option: Color Blue; Size L');
  });

  it('creates stable source provenance metadata', () => {
    const document = normalizeCatalogDocument(createProduct());

    expect(document.metadata).toMatchObject({
      normalizerVersion: 1,
      sourceSystem: 'taans',
      entityType: 'product',
      externalId: PRODUCT_ID,
      sourceRef: `taans:product:${PRODUCT_ID}`,
      slug: 'cotton-t-shirt',
      categoryId: CATEGORY_ID,
      subCategoryIds: [PARENT_ID],
    });
  });

  it('normalizes and deduplicates searchable attributes', () => {
    const document = normalizeCatalogDocument(createProduct());

    expect(document.metadata).toMatchObject({
      tags: ['casual', 'summer'],
      colors: ['Blue', 'Red'],
      sizes: ['L', 'M'],
      materials: ['Cotton'],
      variantOptions: [
        { color: 'Blue', size: 'L' },
        { color: 'Red', size: 'M' },
      ],
    });
  });

  it('excludes commerce fields and unknown internal fields', () => {
    const product = createProduct();

    const contaminatedProduct = {
      ...product,
      costPrice: 'private-cost-marker',
      internalNote: 'private-admin-marker',
      knowledge: {
        ...product.knowledge,
        confidentialValue: 'private-knowledge-marker',
      },
    };

    const document = normalizeCatalogDocument(contaminatedProduct);

    const serialized = JSON.stringify(document);

    expect(serialized).not.toContain('987654321');
    expect(serialized).not.toContain('private-cost-marker');
    expect(serialized).not.toContain('private-admin-marker');
    expect(serialized).not.toContain('private-knowledge-marker');

    expect(document.metadata).not.toHaveProperty('price');
    expect(document.metadata).not.toHaveProperty('salePrice');
    expect(document.metadata).not.toHaveProperty('stock');
    expect(document.metadata).not.toHaveProperty('costPrice');
  });

  it('keeps the hash unchanged for price and stock changes', () => {
    const product = createProduct();

    const original = normalizeCatalogDocument(product);

    product.commerce.price = 1999;
    product.commerce.salePrice = 1499;
    product.commerce.stock = 100;

    const updated = normalizeCatalogDocument(product);

    expect(updated.contentHash).toBe(original.contentHash);
  });

  it('keeps the hash unchanged for timestamp-only changes', () => {
    const product = createProduct();

    const original = normalizeCatalogDocument(product);

    product.sourceUpdatedAt = '2026-02-01T10:00:00.000Z';

    const updated = normalizeCatalogDocument(product);

    expect(updated.contentHash).toBe(original.contentHash);

    expect(updated.source.sourceUpdatedAt).not.toEqual(original.source.sourceUpdatedAt);
  });

  it('detects changed searchable content', () => {
    const product = createProduct();

    const original = normalizeCatalogDocument(product);

    product.knowledge.description = 'A new product description';

    const updated = normalizeCatalogDocument(product);

    expect(updated.contentHash).not.toBe(original.contentHash);
  });

  it('keeps the hash stable after list reordering', () => {
    const product = createProduct();

    const original = normalizeCatalogDocument(product);

    product.knowledge.tags.reverse();
    product.knowledge.attributes.colors.reverse();
    product.knowledge.attributes.sizes.reverse();
    product.knowledge.variantOptions.reverse();

    const updated = normalizeCatalogDocument(product);

    expect(updated.contentHash).toBe(original.contentHash);

    expect(updated.content).toBe(original.content);
    expect(updated.metadata).toEqual(original.metadata);
  });

  it('does not depend on populated category names', () => {
    const product = createProduct();

    const original = normalizeCatalogDocument(product);

    product.knowledge.category = {
      externalId: CATEGORY_ID,
      name: 'Renamed Clothing',
      slug: 'renamed-clothing',
    };

    const updated = normalizeCatalogDocument(product);

    expect(updated.contentHash).toBe(original.contentHash);
  });

  it('detects a changed category relationship', () => {
    const product = createProduct();

    const original = normalizeCatalogDocument(product);

    product.knowledge.category = {
      externalId: PARENT_ID,
      name: 'Fashion',
      slug: 'fashion',
    };

    const updated = normalizeCatalogDocument(product);

    expect(updated.contentHash).not.toBe(original.contentHash);
  });

  it('handles missing optional content', () => {
    const product = createProduct();

    product.knowledge.description = null;
    product.knowledge.shortDescription = '   ';
    product.knowledge.brand = null;
    product.knowledge.category = null;
    product.knowledge.subCategoryIds = [];
    product.knowledge.tags = ['   '];

    product.knowledge.attributes = {
      colors: [],
      sizes: [],
      materials: [],
    };

    product.knowledge.variantOptions = [{ color: null, size: null }];

    const document = normalizeCatalogDocument(product);

    expect(document.content).toBe('Product: Cotton T-shirt');

    expect(document.metadata).toMatchObject({
      categoryId: null,
      tags: [],
      variantOptions: [],
    });
  });

  it('normalizes equivalent Unicode text consistently', () => {
    const first = createProduct();
    const second = createProduct();

    first.knowledge.name = 'Caf\u00e9';
    second.knowledge.name = 'Cafe\u0301';

    expect(normalizeCatalogDocument(first).contentHash).toBe(
      normalizeCatalogDocument(second).contentHash,
    );
  });

  it('removes null characters from searchable text', () => {
    const product = createProduct();

    product.knowledge.description = 'Cotton\u0000fabric';

    expect(normalizeCatalogDocument(product).content).toContain('Description: Cotton fabric');
  });

  it('rejects invalid source identity', () => {
    const product = createProduct();

    product.externalId = 'invalid-id';

    expect(() => normalizeCatalogDocument(product)).toThrow(
      'Catalogue record could not be normalized',
    );
  });

  it('rejects an invalid category reference identity', () => {
    const product = createProduct();

    product.knowledge.category = {
      externalId: 'invalid-category-id',
      name: 'Clothing',
      slug: 'clothing',
    };

    expect(() => normalizeCatalogDocument(product)).toThrow(
      'Catalogue record could not be normalized',
    );
  });

  it('rejects invalid source timestamps', () => {
    const product = createProduct();

    product.sourceUpdatedAt = 'invalid-date';

    expect(() => normalizeCatalogDocument(product)).toThrow(
      'Catalogue record could not be normalized',
    );
  });

  it('rejects blank product titles', () => {
    const product = createProduct();

    product.knowledge.name = '    ';

    expect(() => normalizeCatalogDocument(product)).toThrow(
      'Catalogue record could not be normalized',
    );
  });

  it('rejects blank source slugs', () => {
    const product = createProduct();

    product.knowledge.slug = '    ';

    expect(() => normalizeCatalogDocument(product)).toThrow(
      'Catalogue record could not be normalized',
    );
  });

  it('normalizes category documents', () => {
    const document = normalizeCatalogDocument(createCategory());

    expect(document.source.entityType).toBe('category');
    expect(document.title).toBe('Clothing');

    expect(document.content).toBe('Category: Clothing\nDescription: Everyday fashion products');

    expect(document.metadata).toMatchObject({
      sourceRef: `taans:category:${CATEGORY_ID}`,
      parentCategoryIds: [PARENT_ID],
      level: 1,
    });
  });

  it('keeps product and category source identities distinct', () => {
    const product = createProduct();
    const category = createCategory();

    category.externalId = product.externalId;

    const productDocument = normalizeCatalogDocument(product);
    const categoryDocument = normalizeCatalogDocument(category);

    expect(productDocument.metadata.sourceRef).not.toBe(categoryDocument.metadata.sourceRef);

    expect(productDocument.contentHash).not.toBe(categoryDocument.contentHash);
  });

  it('does not mutate the original catalogue DTO', () => {
    const product = createProduct();

    const original = structuredClone(product);

    normalizeCatalogDocument(product);

    expect(product).toEqual(original);
  });
});
