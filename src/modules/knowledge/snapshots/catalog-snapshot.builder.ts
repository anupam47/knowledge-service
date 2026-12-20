import type { CatalogEntityDto } from '../../../integrations/taans/catalog.types.js';

import { AppError } from '../../../shared/errors/app-error.js';

import { normalizeCatalogDocument } from '../ingestion/catalog-document.normalizer.js';

import type { CatalogSnapshot, CatalogSnapshotDocument } from './catalog-snapshot.types.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

const MAX_ENTITY_COUNT = 100;

function invalidSnapshot(): AppError {
  return new AppError('CATALOG_SNAPSHOT_INVALID', 500, 'Invalid catalogue snapshot');
}

export function buildCatalogSnapshot(
  jobId: string,

  entities: readonly CatalogEntityDto[],

  capturedAt = new Date(),
): CatalogSnapshot {
  if (!UUID_PATTERN.test(jobId) || !Number.isFinite(capturedAt.getTime())) {
    throw invalidSnapshot();
  }

  const selectedProductCount = entities.filter((entity) => entity.entityType === 'product').length;

  const selectedCategoryCount = entities.length - selectedProductCount;

  if (selectedProductCount > MAX_ENTITY_COUNT || selectedCategoryCount > MAX_ENTITY_COUNT) {
    throw invalidSnapshot();
  }

  const records: CatalogSnapshotDocument[] = [];

  const identities = new Set<string>();

  let rejectedCount = 0;

  for (const entity of entities) {
    const identity = [entity.sourceSystem, entity.entityType, entity.externalId].join(':');

    if (identities.has(identity)) {
      throw invalidSnapshot();
    }

    identities.add(identity);

    try {
      const normalized = normalizeCatalogDocument(entity);

      const source = normalized.source;

      if (source.sourceUpdatedAt === null) {
        throw new AppError(
          'CATALOG_DOCUMENT_INVALID',
          502,
          'Catalogue source timestamp is required',
        );
      }

      // Preserve only the explicitly normalized
      // knowledge document and its source provenance.
      records.push({
        source: {
          sourceSystem: source.sourceSystem,
          entityType: source.entityType,
          externalId: source.externalId,
          status: entity.status,
          sourceUpdatedAt: source.sourceUpdatedAt.toISOString(),
        },

        title: normalized.title,

        content: normalized.content,

        contentHash: normalized.contentHash,

        metadata: normalized.metadata,
      });
    } catch (error: unknown) {
      if (error instanceof AppError && error.code === 'CATALOG_DOCUMENT_INVALID') {
        // Preserve the rejection count, not the malformed
        // or potentially confidential raw upstream record.
        rejectedCount += 1;

        continue;
      }

      throw error;
    }
  }

  return {
    formatVersion: 1,

    scope: 'selected_sample',

    jobId,

    sourceSystem: 'taans',

    capturedAt: capturedAt.toISOString(),

    selectedProductCount,

    selectedCategoryCount,

    rejectedCount,

    records,
  };
}

export function serializeCatalogSnapshot(snapshot: CatalogSnapshot): Buffer {
  return Buffer.from(JSON.stringify(snapshot), 'utf8');
}
