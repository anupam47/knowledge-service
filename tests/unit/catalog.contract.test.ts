import { describe, expect, it } from 'vitest';

import {
  catalogCategorySchema,
  catalogProductSchema,
  categoryListResponseSchema,
  productListResponseSchema,
} from '../../src/integrations/taans/catalog.contract.js';

const categoryId = '507f1f77bcf86cd799439011';
const productId = '507f1f77bcf86cd799439012';

const categoryReference = {
  _id: categoryId,
  name: 'Electronics',
  slug: 'electronics',
};

const product = {
  _id: productId,
  name: 'Test Headphones',
  slug: 'test-headphones',
  description: 'Wireless headphones',
  shortDescription: 'Bluetooth headphones',
  brand: 'Test Brand',
  category: categoryReference,
  subCategories: [],
  tags: ['wireless', 'audio'],
  attributes: {
    color: ['black'],
    material: ['plastic'],
  },
  variants: [
    {
      attributes: { color: 'black' },
      price: 1999,
      salePrice: 1499,
      stock: 10,
    },
  ],
  price: 1999,
  salePrice: 1499,
  currency: 'INR',
  stock: 10,
  isActive: true,
  isDeleted: false,
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const category = {
  ...categoryReference,
  description: 'Electronic products',
  parentCategory: [],
  level: 0,
  isActive: true,
  isDeleted: false,
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const productPage = {
  success: true,
  totalproduct: 1,
  page: 1,
  totalpage: 1,
  count: 1,
  data: [product],
};

describe('Taans product contract', () => {
  it('accepts a valid active product', () => {
    expect(catalogProductSchema.parse(product)).toEqual(product);
  });

  it('accepts an unpopulated category reference', () => {
    const result = catalogProductSchema.parse({
      ...product,
      category: categoryId,
    });

    expect(result.category).toBe(categoryId);
  });

  it('accepts a missing populated category represented by null', () => {
    const result = catalogProductSchema.parse({
      ...product,
      category: null,
    });

    expect(result.category).toBeNull();
  });

  it('supports optional product information', () => {
    const result = catalogProductSchema.parse({
      _id: productId,
      name: 'Minimal product',
      slug: 'minimal-product',
      category: categoryId,
      price: 100,
      isActive: true,
      isDeleted: false,
      updatedAt: '2026-01-01T00:00:00.000Z',
    });

    expect(result.tags).toEqual([]);
    expect(result.variants).toEqual([]);
    expect(result.subCategories).toEqual([]);
  });

  it('strips sensitive and unknown product fields', () => {
    const result = catalogProductSchema.parse({
      ...product,
      costPrice: 999,
      createdBy: 'private-user',
      __v: 0,
      images: [
        {
          url: 'https://example.test/image.jpg',
          public_id: 'internal-storage-id',
        },
      ],
    });

    expect(result).toEqual(product);
    expect(result).not.toHaveProperty('costPrice');
    expect(result).not.toHaveProperty('createdBy');
    expect(result).not.toHaveProperty('images');
  });

  it('strips unknown fields from nested objects', () => {
    const result = catalogProductSchema.parse({
      ...product,
      category: {
        ...categoryReference,
        privateMetadata: 'sensitive',
      },
      variants: [
        {
          ...product.variants[0],
          costPrice: 750,
          supplierId: 'private-supplier',
        },
      ],
    });

    expect(result).toEqual(product);
  });

  it.each([
    { label: 'invalid ID', value: { _id: 'invalid' } },
    { label: 'blank name', value: { name: '' } },
    { label: 'missing slug', value: { slug: undefined } },
    { label: 'negative price', value: { price: -1 } },
    { label: 'string price', value: { price: '100' } },
    { label: 'negative stock', value: { stock: -1 } },
    { label: 'fractional stock', value: { stock: 1.5 } },
    { label: 'invalid currency', value: { currency: 'invalid' } },
    { label: 'inactive product', value: { isActive: false } },
    { label: 'deleted product', value: { isDeleted: true } },
    { label: 'missing status', value: { isActive: undefined } },
    { label: 'invalid timestamp', value: { updatedAt: 'invalid' } },
    { label: 'missing timestamp', value: { updatedAt: undefined } },
    {
      label: 'oversized description',
      value: { description: 'x'.repeat(50001) },
    },
    {
      label: 'invalid variant',
      value: { variants: [{ price: -10 }] },
    },
  ])('rejects $label', ({ value }) => {
    expect(
      catalogProductSchema.safeParse({
        ...product,
        ...value,
      }).success,
    ).toBe(false);
  });
});

describe('Taans category contract', () => {
  it('accepts a valid active category', () => {
    expect(catalogCategorySchema.parse(category)).toEqual(category);
  });

  it('accepts populated parent category references', () => {
    const parents = [
      {
        _id: '507f1f77bcf86cd799439013',
        name: 'Parent category',
        slug: 'parent-category',
      },
    ];

    const result = catalogCategorySchema.parse({
      ...category,
      parentCategory: parents,
    });

    expect(result.parentCategory).toEqual(parents);
  });

  it('strips private category metadata', () => {
    const result = catalogCategorySchema.parse({
      ...category,
      createdBy: 'private-user',
      updatedBy: 'private-user',
      image: {
        cloudinaryId: 'private-storage-id',
      },
    });

    expect(result).toEqual(category);
  });

  it.each([
    { label: 'invalid identity', value: { _id: 'invalid' } },
    { label: 'blank name', value: { name: '' } },
    { label: 'negative level', value: { level: -1 } },
    { label: 'inactive category', value: { isActive: false } },
    { label: 'deleted category', value: { isDeleted: true } },
    { label: 'invalid timestamp', value: { updatedAt: 'invalid' } },
  ])('rejects $label', ({ value }) => {
    expect(
      catalogCategorySchema.safeParse({
        ...category,
        ...value,
      }).success,
    ).toBe(false);
  });
});

describe('Taans product pagination contract', () => {
  it('accepts a valid product page', () => {
    expect(productListResponseSchema.parse(productPage)).toEqual(productPage);
  });

  it('accepts an empty catalogue', () => {
    const response = {
      success: true,
      totalproduct: 0,
      page: 1,
      totalpage: 0,
      count: 0,
      data: [],
    };

    expect(productListResponseSchema.parse(response)).toEqual(response);
  });

  it.each([
    { label: 'invalid page', value: { page: 0 } },
    { label: 'negative total', value: { totalproduct: -1 } },
    { label: 'mismatched count', value: { count: 2 } },
    { label: 'count exceeds total', value: { totalproduct: 0 } },
    { label: 'missing total pages', value: { totalpage: 0 } },
    { label: 'too many pages', value: { totalpage: 2 } },
    { label: 'page outside range', value: { page: 2 } },
    { label: 'unsuccessful response', value: { success: false } },
  ])('rejects $label', ({ value }) => {
    expect(
      productListResponseSchema.safeParse({
        ...productPage,
        ...value,
      }).success,
    ).toBe(false);
  });

  it('rejects duplicate product identities', () => {
    expect(
      productListResponseSchema.safeParse({
        ...productPage,
        totalproduct: 2,
        count: 2,
        data: [product, product],
      }).success,
    ).toBe(false);
  });

  it('rejects a catalogue response exceeding the item limit', () => {
    const data = Array.from({ length: 101 }, (_, index) => ({
      ...product,
      _id: (index + 1).toString(16).padStart(24, '0'),
    }));

    expect(
      productListResponseSchema.safeParse({
        ...productPage,
        totalproduct: 101,
        count: 101,
        data,
      }).success,
    ).toBe(false);
  });
});

describe('Taans category list contract', () => {
  it('accepts a valid category list', () => {
    const response = {
      success: true,
      count: 1,
      data: [category],
    };

    expect(categoryListResponseSchema.parse(response)).toEqual(response);
  });

  it('accepts an empty category list', () => {
    const response = {
      success: true,
      count: 0,
      data: [],
    };

    expect(categoryListResponseSchema.parse(response)).toEqual(response);
  });

  it('rejects mismatched category count', () => {
    expect(
      categoryListResponseSchema.safeParse({
        success: true,
        count: 2,
        data: [category],
      }).success,
    ).toBe(false);
  });

  it('rejects duplicate category identities', () => {
    expect(
      categoryListResponseSchema.safeParse({
        success: true,
        count: 2,
        data: [category, category],
      }).success,
    ).toBe(false);
  });
});
