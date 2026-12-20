import { z } from 'zod';

const MAX_PRODUCTS_PER_RESPONSE = 100;
const MAX_CATEGORIES_PER_RESPONSE = 1000;

const objectIdSchema = z.string().regex(/^[a-f0-9]{24}$/u);

const nameSchema = z.string().trim().min(1).max(256);

const shortTextSchema = z.string().max(256);

const descriptionSchema = z.string().max(50_000).nullish();

const textListSchema = z.array(shortTextSchema).max(100);

const priceSchema = z.number().nonnegative();

const stockSchema = z.number().int().nonnegative();

const categoryReferenceSchema = z.object({
  _id: objectIdSchema,
  name: nameSchema,
  slug: nameSchema,
});

const categoryLinkSchema = z.union([objectIdSchema, categoryReferenceSchema]);

const productAttributesSchema = z.object({
  color: textListSchema.nullish(),
  size: textListSchema.nullish(),
  material: textListSchema.nullish(),
});

const variantAttributesSchema = z.object({
  color: shortTextSchema.nullish(),
  size: shortTextSchema.nullish(),
});

const productVariantSchema = z.object({
  attributes: variantAttributesSchema.nullish(),
  price: priceSchema,
  salePrice: priceSchema.nullish(),
  stock: stockSchema.nullish(),
});

export const catalogProductSchema = z.object({
  _id: objectIdSchema,

  name: nameSchema,
  slug: nameSchema,

  description: descriptionSchema,
  shortDescription: descriptionSchema,
  brand: shortTextSchema.nullish(),

  category: categoryLinkSchema.nullable(),

  subCategories: z.array(objectIdSchema).max(100).default([]),

  tags: textListSchema.default([]),

  attributes: productAttributesSchema.nullish(),

  variants: z.array(productVariantSchema).max(500).default([]),

  price: priceSchema,
  salePrice: priceSchema.nullish(),

  currency: z
    .string()
    .regex(/^[A-Z]{3}$/u)
    .nullish(),

  stock: stockSchema.nullish(),

  isActive: z.literal(true),
  isDeleted: z.literal(false),

  updatedAt: z.iso.datetime(),
});

export const catalogCategorySchema = z.object({
  _id: objectIdSchema,

  name: nameSchema,
  slug: nameSchema,

  description: descriptionSchema,

  parentCategory: z.array(categoryLinkSchema).max(100).default([]),

  level: z.number().int().nonnegative().nullish(),

  isActive: z.literal(true),
  isDeleted: z.literal(false),

  updatedAt: z.iso.datetime(),
});

export const productListResponseSchema = z
  .object({
    success: z.literal(true),

    totalproduct: z.number().int().nonnegative(),
    page: z.number().int().positive(),
    totalpage: z.number().int().nonnegative(),

    count: z.number().int().nonnegative(),

    data: z.array(catalogProductSchema).max(MAX_PRODUCTS_PER_RESPONSE),
  })
  .superRefine((response, context) => {
    if (response.count !== response.data.length) {
      context.addIssue({
        code: 'custom',
        path: ['count'],
        message: 'Product count does not match response data',
      });
    }

    if (response.count > response.totalproduct) {
      context.addIssue({
        code: 'custom',
        path: ['totalproduct'],
        message: 'Product count exceeds catalogue total',
      });
    }

    if (
      (response.totalproduct === 0 && response.totalpage !== 0) ||
      (response.totalproduct > 0 && response.totalpage === 0) ||
      response.totalpage > response.totalproduct
    ) {
      context.addIssue({
        code: 'custom',
        path: ['totalpage'],
        message: 'Invalid product pagination metadata',
      });
    }

    if (response.data.length > 0 && response.page > response.totalpage) {
      context.addIssue({
        code: 'custom',
        path: ['page'],
        message: 'Product data returned outside available pages',
      });
    }

    const ids = new Set(response.data.map((product) => product._id));

    if (ids.size !== response.data.length) {
      context.addIssue({
        code: 'custom',
        path: ['data'],
        message: 'Duplicate product identities',
      });
    }
  });

export const categoryListResponseSchema = z
  .object({
    success: z.literal(true),

    count: z.number().int().nonnegative(),

    data: z.array(catalogCategorySchema).max(MAX_CATEGORIES_PER_RESPONSE),
  })
  .superRefine((response, context) => {
    if (response.count !== response.data.length) {
      context.addIssue({
        code: 'custom',
        path: ['count'],
        message: 'Category count does not match response data',
      });
    }

    const ids = new Set(response.data.map((category) => category._id));

    if (ids.size !== response.data.length) {
      context.addIssue({
        code: 'custom',
        path: ['data'],
        message: 'Duplicate category identities',
      });
    }
  });

export type CatalogProduct = z.infer<typeof catalogProductSchema>;

export type CatalogCategory = z.infer<typeof catalogCategorySchema>;

export type ProductListResponse = z.infer<typeof productListResponseSchema>;

export type CategoryListResponse = z.infer<typeof categoryListResponseSchema>;
