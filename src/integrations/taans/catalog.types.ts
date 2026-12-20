export interface CatalogCategoryReferenceDto {
  externalId: string;
  name: string | null;
  slug: string | null;
}

export interface CatalogVariantOptionDto {
  color: string | null;
  size: string | null;
}

export interface CatalogVariantCommerceDto {
  options: CatalogVariantOptionDto;
  price: number;
  salePrice: number | null;
  stock: number | null;
}

export interface CatalogProductDto {
  sourceSystem: 'taans';
  entityType: 'product';
  externalId: string;
  sourceUpdatedAt: string;
  status: 'active';

  knowledge: {
    name: string;
    slug: string;
    description: string | null;
    shortDescription: string | null;
    brand: string | null;

    category: CatalogCategoryReferenceDto | null;
    subCategoryIds: string[];

    tags: string[];

    attributes: {
      colors: string[];
      sizes: string[];
      materials: string[];
    };

    variantOptions: CatalogVariantOptionDto[];
  };

  commerce: {
    price: number;
    salePrice: number | null;
    currency: string | null;
    stock: number | null;
    variants: CatalogVariantCommerceDto[];
  };
}

export interface CatalogCategoryDto {
  sourceSystem: 'taans';
  entityType: 'category';
  externalId: string;
  sourceUpdatedAt: string;
  status: 'active';

  knowledge: {
    name: string;
    slug: string;
    description: string | null;
    parentCategories: CatalogCategoryReferenceDto[];
    level: number | null;
  };
}

export type CatalogEntityDto = CatalogProductDto | CatalogCategoryDto;

export interface CatalogProductPageDto {
  page: number;
  pageSize: number;
  totalProducts: number;
  totalPages: number;
  count: number;
  items: CatalogProductDto[];
}

export interface CatalogCategoryListDto {
  count: number;
  items: CatalogCategoryDto[];
}
