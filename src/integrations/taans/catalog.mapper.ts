import type { CatalogCategory, CatalogProduct } from './catalog.contract.js';

import type {
  CatalogCategoryDto,
  CatalogCategoryReferenceDto,
  CatalogProductDto,
  CatalogVariantOptionDto,
} from './catalog.types.js';

type CategoryLink = NonNullable<CatalogProduct['category']>;

function normalizeText(value: string | null | undefined): string | null {
  const normalized = value?.trim();

  return normalized ? normalized : null;
}

function normalizeTextList(values: readonly string[] | null | undefined): string[] {
  const normalized = (values ?? [])
    .map((value) => value.trim())
    .filter((value) => value.length > 0);

  return [...new Set(normalized)].sort();
}

function mapCategoryReference(reference: CategoryLink): CatalogCategoryReferenceDto {
  if (typeof reference === 'string') {
    return {
      externalId: reference,
      name: null,
      slug: null,
    };
  }

  return {
    externalId: reference._id,
    name: reference.name,
    slug: reference.slug,
  };
}

function mapVariantOptions(variant: CatalogProduct['variants'][number]): CatalogVariantOptionDto {
  return {
    color: normalizeText(variant.attributes?.color),
    size: normalizeText(variant.attributes?.size),
  };
}

function getUniqueVariantOptions(product: CatalogProduct): CatalogVariantOptionDto[] {
  const options = new Map<string, CatalogVariantOptionDto>();

  for (const variant of product.variants) {
    const value = mapVariantOptions(variant);

    if (value.color === null && value.size === null) {
      continue;
    }

    const key = JSON.stringify([value.color, value.size]);

    options.set(key, value);
  }

  return [...options.keys()].sort().flatMap((key) => {
    const value = options.get(key);

    return value ? [value] : [];
  });
}

export function mapCatalogProduct(product: CatalogProduct): CatalogProductDto {
  return {
    sourceSystem: 'taans',
    entityType: 'product',
    externalId: product._id,
    sourceUpdatedAt: product.updatedAt,
    status: 'active',

    knowledge: {
      name: product.name,
      slug: product.slug,

      description: normalizeText(product.description),
      shortDescription: normalizeText(product.shortDescription),
      brand: normalizeText(product.brand),

      category: product.category === null ? null : mapCategoryReference(product.category),

      subCategoryIds: normalizeTextList(product.subCategories),
      tags: normalizeTextList(product.tags),

      attributes: {
        colors: normalizeTextList(product.attributes?.color),
        sizes: normalizeTextList(product.attributes?.size),
        materials: normalizeTextList(product.attributes?.material),
      },

      variantOptions: getUniqueVariantOptions(product),
    },

    commerce: {
      price: product.price,
      salePrice: product.salePrice ?? null,
      currency: product.currency ?? null,
      stock: product.stock ?? null,

      variants: product.variants.map((variant) => ({
        options: mapVariantOptions(variant),
        price: variant.price,
        salePrice: variant.salePrice ?? null,
        stock: variant.stock ?? null,
      })),
    },
  };
}

export function mapCatalogCategory(category: CatalogCategory): CatalogCategoryDto {
  return {
    sourceSystem: 'taans',
    entityType: 'category',
    externalId: category._id,
    sourceUpdatedAt: category.updatedAt,
    status: 'active',

    knowledge: {
      name: category.name,
      slug: category.slug,
      description: normalizeText(category.description),

      parentCategories: category.parentCategory.map(mapCategoryReference),

      level: category.level ?? null,
    },
  };
}
