import { describe, expect, it } from 'vitest';

import {
  catalogCategorySchema,
  catalogProductSchema,
} from '../../src/integrations/taans/catalog.contract.js';

import {
  mapCatalogCategory,
  mapCatalogProduct,
} from '../../src/integrations/taans/catalog.mapper.js';

const productId = '507f1f77bcf86cd799439012';
const categoryId = '507f1f77bcf86cd799439011';
const subCategoryId = '507f1f77bcf86cd799439013';

const categoryReference = {
  _id: categoryId,
  name: 'Electronics',
  slug: 'electronics',
};

const rawProduct = {
  _id: productId,
  name: 'Wireless Headphones',
  slug: 'wireless-headphones',
  description: '  Bluetooth headphones  ',
  brand: '  Test Brand  ',
  category: categoryReference,
  subCategories: [subCategoryId, subCategoryId],
  tags: ['wireless', ' audio ', 'wireless', ''],
  attributes: {
    color: ['black', ' black ', 'blue'],
    size: ['standard'],
    material: ['plastic'],
  },
  variants: [
    {
      attributes: { color: 'black', size: 'standard' },
      price: 1999,
      stock: 5,
    },
    {
      attributes: { color: 'black', size: 'standard' },
      price: 2099,
      stock: 3,
    },
  ],
  price: 1999,
  salePrice: 1499,
  currency: 'INR',
  stock: 8,
  isActive: true,
  isDeleted: false,
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const rawCategory = {
  ...categoryReference,
  description: '  Electronic products  ',
  parentCategory: [],
  level: 0,
  isActive: true,
  isDeleted: false,
  updatedAt: '2026-01-01T00:00:00.000Z',
};

describe('Taans catalogue product mapper', () => {
  it('maps external source identity and timestamp', () => {
    const result = mapCatalogProduct(catalogProductSchema.parse(rawProduct));

    expect(result.sourceSystem).toBe('taans');
    expect(result.entityType).toBe('product');
    expect(result.externalId).toBe(productId);
    expect(result.sourceUpdatedAt).toBe(rawProduct.updatedAt);
    expect(result.status).toBe('active');
  });

  it('normalizes product text', () => {
    const result = mapCatalogProduct(catalogProductSchema.parse(rawProduct));

    expect(result.knowledge.description).toBe('Bluetooth headphones');
    expect(result.knowledge.brand).toBe('Test Brand');
    expect(result.knowledge.shortDescription).toBeNull();
  });

  it('deduplicates and sorts product tags and attributes', () => {
    const result = mapCatalogProduct(catalogProductSchema.parse(rawProduct));

    expect(result.knowledge.tags).toEqual(['audio', 'wireless']);

    expect(result.knowledge.attributes.colors).toEqual(['black', 'blue']);

    expect(result.knowledge.subCategoryIds).toEqual([subCategoryId]);
  });

  it('maps populated category references', () => {
    const result = mapCatalogProduct(catalogProductSchema.parse(rawProduct));

    expect(result.knowledge.category).toEqual({
      externalId: categoryId,
      name: 'Electronics',
      slug: 'electronics',
    });
  });

  it('maps an unpopulated category reference', () => {
    const result = mapCatalogProduct(
      catalogProductSchema.parse({
        ...rawProduct,
        category: categoryId,
      }),
    );

    expect(result.knowledge.category).toEqual({
      externalId: categoryId,
      name: null,
      slug: null,
    });
  });

  it('preserves a null category reference', () => {
    const result = mapCatalogProduct(
      catalogProductSchema.parse({
        ...rawProduct,
        category: null,
      }),
    );

    expect(result.knowledge.category).toBeNull();
  });

  it('normalizes duplicate variant options', () => {
    const result = mapCatalogProduct(catalogProductSchema.parse(rawProduct));

    expect(result.knowledge.variantOptions).toEqual([
      {
        color: 'black',
        size: 'standard',
      },
    ]);

    expect(result.commerce.variants).toHaveLength(2);
  });

  it('produces deterministic ordering for variant options', () => {
    const variants = [
      { attributes: { color: 'red' }, price: 1999 },
      { attributes: { color: 'black' }, price: 1999 },
    ];

    const first = mapCatalogProduct(
      catalogProductSchema.parse({
        ...rawProduct,
        variants,
      }),
    );

    const second = mapCatalogProduct(
      catalogProductSchema.parse({
        ...rawProduct,
        variants: [...variants].reverse(),
      }),
    );

    expect(first.knowledge).toEqual(second.knowledge);
  });

  it('omits empty variant options from knowledge data', () => {
    const result = mapCatalogProduct(
      catalogProductSchema.parse({
        ...rawProduct,
        variants: [{ price: 100 }],
      }),
    );

    expect(result.knowledge.variantOptions).toEqual([]);
    expect(result.commerce.variants).toHaveLength(1);
  });

  it('separates commerce data from knowledge data', () => {
    const result = mapCatalogProduct(catalogProductSchema.parse(rawProduct));

    expect(result.knowledge).not.toHaveProperty('price');
    expect(result.knowledge).not.toHaveProperty('salePrice');
    expect(result.knowledge).not.toHaveProperty('stock');

    expect(result.commerce.price).toBe(1999);
    expect(result.commerce.salePrice).toBe(1499);
    expect(result.commerce.currency).toBe('INR');
    expect(result.commerce.stock).toBe(8);
  });

  it('keeps knowledge unchanged when commerce facts change', () => {
    const first = mapCatalogProduct(catalogProductSchema.parse(rawProduct));

    const second = mapCatalogProduct(
      catalogProductSchema.parse({
        ...rawProduct,
        price: 2499,
        salePrice: 1799,
        stock: 2,
        updatedAt: '2026-01-02T00:00:00.000Z',
      }),
    );

    expect(first.knowledge).toEqual(second.knowledge);
    expect(first.commerce).not.toEqual(second.commerce);
  });

  it('preserves unknown commerce facts as null', () => {
    const result = mapCatalogProduct(
      catalogProductSchema.parse({
        ...rawProduct,
        salePrice: undefined,
        stock: undefined,
        currency: undefined,
        attributes: undefined,
      }),
    );

    expect(result.commerce.salePrice).toBeNull();
    expect(result.commerce.stock).toBeNull();
    expect(result.commerce.currency).toBeNull();

    expect(result.knowledge.attributes).toEqual({
      colors: [],
      sizes: [],
      materials: [],
    });
  });

  it('does not expose confidential upstream fields', () => {
    const result = mapCatalogProduct(
      catalogProductSchema.parse({
        ...rawProduct,
        costPrice: 999,
        supplierId: 'private-value',
      }),
    );

    expect(JSON.stringify(result)).not.toContain('costPrice');
    expect(JSON.stringify(result)).not.toContain('supplierId');
    expect(JSON.stringify(result)).not.toContain('private-value');
  });
});

describe('Taans catalogue category mapper', () => {
  it('maps category identity and knowledge content', () => {
    const result = mapCatalogCategory(catalogCategorySchema.parse(rawCategory));

    expect(result).toEqual({
      sourceSystem: 'taans',
      entityType: 'category',
      externalId: categoryId,
      sourceUpdatedAt: rawCategory.updatedAt,
      status: 'active',
      knowledge: {
        name: 'Electronics',
        slug: 'electronics',
        description: 'Electronic products',
        parentCategories: [],
        level: 0,
      },
    });
  });

  it('maps populated and unpopulated parent categories', () => {
    const result = mapCatalogCategory(
      catalogCategorySchema.parse({
        ...rawCategory,
        parentCategory: [
          subCategoryId,
          {
            _id: productId,
            name: 'Root category',
            slug: 'root-category',
          },
        ],
      }),
    );

    expect(result.knowledge.parentCategories).toEqual([
      {
        externalId: subCategoryId,
        name: null,
        slug: null,
      },
      {
        externalId: productId,
        name: 'Root category',
        slug: 'root-category',
      },
    ]);
  });

  it('normalizes blank descriptions and missing levels', () => {
    const result = mapCatalogCategory(
      catalogCategorySchema.parse({
        ...rawCategory,
        description: '   ',
        level: undefined,
      }),
    );

    expect(result.knowledge.description).toBeNull();
    expect(result.knowledge.level).toBeNull();
  });
});
