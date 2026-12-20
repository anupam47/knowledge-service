import type {
  CatalogEntityDto,
  CatalogVariantOptionDto,
} from '../../../integrations/taans/catalog.types.js';

import { AppError } from '../../../shared/errors/app-error.js';
import type { JsonObject } from '../../../shared/types/json.types.js';

import type { SourceUpsertInput } from '../sources/source.types.js';

import type { NormalizedCatalogDocument } from './catalog-document.types.js';
import { createDocumentContentHash } from './document-hash.js';

const NORMALIZER_VERSION = 1;

function invalidDocument(): AppError {
  return new AppError('CATALOG_DOCUMENT_INVALID', 502, 'Catalogue record could not be normalized');
}

function normalizeText(value: string | null): string | null {
  if (value === null) {
    return null;
  }

  const normalized = value.normalize('NFC').replaceAll('\u0000', ' ').replace(/\s+/gu, ' ').trim();

  return normalized.length > 0 ? normalized : null;
}

function requireText(value: string): string {
  const normalized = normalizeText(value);

  if (normalized === null) {
    throw invalidDocument();
  }

  return normalized;
}

function validateExternalId(value: string): string {
  if (!/^[0-9a-f]{24}$/u.test(value)) {
    throw invalidDocument();
  }

  return value;
}

function normalizeIds(values: readonly string[]): string[] {
  return [...new Set(values.map(validateExternalId))].sort();
}

function normalizeTextList(values: readonly string[]): string[] {
  const normalized = new Set<string>();

  for (const value of values) {
    const text = normalizeText(value);

    if (text !== null) {
      normalized.add(text);
    }
  }

  return [...normalized].sort();
}

function normalizeVariantOptions(options: readonly CatalogVariantOptionDto[]) {
  const unique = new Map<
    string,
    {
      color: string | null;
      size: string | null;
    }
  >();

  for (const option of options) {
    const color = normalizeText(option.color);
    const size = normalizeText(option.size);

    if (color === null && size === null) {
      continue;
    }

    const key = JSON.stringify([color, size]);

    unique.set(key, {
      color,
      size,
    });
  }

  return [...unique.keys()].sort().map((key) => {
    const option = unique.get(key);

    if (option === undefined) {
      throw invalidDocument();
    }

    return option;
  });
}

function normalizeTimestamp(value: string): Date {
  const timestamp = new Date(value);

  if (!Number.isFinite(timestamp.getTime())) {
    throw invalidDocument();
  }

  return timestamp;
}

function createSource(entity: CatalogEntityDto): SourceUpsertInput {
  return {
    sourceSystem: entity.sourceSystem,
    entityType: entity.entityType,
    externalId: validateExternalId(entity.externalId),
    status: entity.status,
    sourceUpdatedAt: normalizeTimestamp(entity.sourceUpdatedAt),
  };
}

function appendField(lines: string[], label: string, value: string | null): void {
  if (value !== null) {
    lines.push(`${label}: ${value}`);
  }
}

function appendList(lines: string[], label: string, values: readonly string[]): void {
  for (const value of values) {
    lines.push(`${label}: ${value}`);
  }
}

function finalizeDocument(
  source: SourceUpsertInput,
  title: string,
  lines: readonly string[],
  metadata: JsonObject,
): NormalizedCatalogDocument {
  const content = lines.join('\n');

  const contentHash = createDocumentContentHash({
    title,
    content,
    metadata,
  });

  return {
    source,
    title,
    content,
    contentHash,
    metadata,
  };
}

export function normalizeCatalogDocument(entity: CatalogEntityDto): NormalizedCatalogDocument {
  const source = createSource(entity);

  const knowledge = entity.knowledge;

  const title = requireText(knowledge.name);
  const slug = requireText(knowledge.slug);

  const baseMetadata: JsonObject = {
    normalizerVersion: NORMALIZER_VERSION,
    sourceSystem: source.sourceSystem,
    entityType: source.entityType,
    externalId: source.externalId,
    sourceRef: [source.sourceSystem, source.entityType, source.externalId].join(':'),
    slug,
  };

  if (entity.entityType === 'product') {
    const product = entity.knowledge;

    const description = normalizeText(product.description);
    const shortDescription = normalizeText(product.shortDescription);
    const brand = normalizeText(product.brand);

    const tags = normalizeTextList(product.tags);

    const colors = normalizeTextList(product.attributes.colors);
    const sizes = normalizeTextList(product.attributes.sizes);
    const materials = normalizeTextList(product.attributes.materials);

    const variantOptions = normalizeVariantOptions(product.variantOptions);

    const categoryId =
      product.category === null ? null : validateExternalId(product.category.externalId);

    const subCategoryIds = normalizeIds(product.subCategoryIds);

    const lines: string[] = [`Product: ${title}`];

    appendField(lines, 'Brand', brand);
    appendField(lines, 'Short description', shortDescription);
    appendField(lines, 'Description', description);

    appendList(lines, 'Tag', tags);
    appendList(lines, 'Color', colors);
    appendList(lines, 'Size', sizes);
    appendList(lines, 'Material', materials);

    for (const option of variantOptions) {
      const details: string[] = [];

      if (option.color !== null) {
        details.push(`Color ${option.color}`);
      }

      if (option.size !== null) {
        details.push(`Size ${option.size}`);
      }

      lines.push(`Variant option: ${details.join('; ')}`);
    }

    return finalizeDocument(source, title, lines, {
      ...baseMetadata,
      brand,
      categoryId,
      subCategoryIds,
      tags,
      colors,
      sizes,
      materials,
      variantOptions,
    });
  }

  const category = entity.knowledge;

  const description = normalizeText(category.description);

  const parentCategoryIds = normalizeIds(
    category.parentCategories.map((parent) => parent.externalId),
  );

  const lines: string[] = [`Category: ${title}`];

  appendField(lines, 'Description', description);

  return finalizeDocument(source, title, lines, {
    ...baseMetadata,
    parentCategoryIds,
    level: category.level,
  });
}
