import type { PostgresDatabase } from '../../../integrations/postgres/postgres.database.js';

import type { CatalogEntityDto } from '../../../integrations/taans/catalog.types.js';

import { AppError } from '../../../shared/errors/app-error.js';

import { SourceRepository } from '../sources/source.repository.js';

import { DocumentRepository } from '../documents/document.repository.js';

import type { KnowledgeDocument } from '../documents/document.types.js';

import { normalizeCatalogDocument } from './catalog-document.normalizer.js';

import type { NormalizedCatalogDocument } from './catalog-document.types.js';

import type { CatalogIngestionOutcome, CatalogIngestionResult } from './catalog-ingestion.types.js';

type TransactionDatabase = Pick<PostgresDatabase, 'withTransaction'>;

function createResult(
  outcome: CatalogIngestionOutcome,
  sourceId: string,
  document: KnowledgeDocument | null = null,
): CatalogIngestionResult {
  return {
    outcome,
    sourceId,
    documentId: document?.id ?? null,
    revision: document?.revision ?? null,
  };
}

export class CatalogIngestionService {
  constructor(private readonly database: TransactionDatabase) {}

  async ingest(entity: CatalogEntityDto): Promise<CatalogIngestionResult> {
    // Normalize outside the database transaction
    // to reduce database lock duration.
    const normalized = normalizeCatalogDocument(entity);

    return this.ingestNormalized(normalized);
  }

  async ingestNormalized(normalized: NormalizedCatalogDocument): Promise<CatalogIngestionResult> {
    const input = normalized.source;

    if (input.sourceUpdatedAt === null) {
      throw new AppError('CATALOG_DOCUMENT_INVALID', 502, 'Catalogue source timestamp is required');
    }

    const incomingTime = input.sourceUpdatedAt.getTime();

    return this.database.withTransaction(async (transaction) => {
      const sources = new SourceRepository(transaction);

      const documents = new DocumentRepository(transaction);

      // Step 1: Ensure source exists and serialize ingestion.
      const lockedSource = await sources.lockForIngestion(input);

      const storedTime = lockedSource.sourceUpdatedAt?.getTime() ?? null;

      // Step 2: Reject older source observations.
      if (storedTime !== null && incomingTime < storedTime) {
        return createResult('stale', lockedSource.id);
      }

      // Step 3: Reject conflicting status at equal version.
      if (storedTime === incomingTime && lockedSource.status !== input.status) {
        return createResult('conflict', lockedSource.id);
      }

      // Step 4: Read latest revision, including drafts.
      const latest = await documents.findLatestBySourceId(lockedSource.id);

      const latestTime = latest?.sourceUpdatedAt?.getTime() ?? null;

      // Additional protection against a newer stored document.
      if (latestTime !== null && incomingTime < latestTime) {
        return createResult('stale', lockedSource.id);
      }

      // Same source version must not contain conflicting content.
      if (
        latest !== null &&
        (storedTime === incomingTime || latestTime === incomingTime) &&
        latest.contentHash !== normalized.contentHash
      ) {
        return createResult('conflict', lockedSource.id);
      }

      // If a previously inactive/deleted source is legitimately
      // reactivated by a newer version, do not expose an old
      // current document automatically.
      if (lockedSource.status !== input.status) {
        await documents.deactivateCurrent(lockedSource.id);
      }

      // Step 5: Refresh source status and freshness.
      const updatedSource = await sources.upsert(input);

      if (updatedSource === null || updatedSource.id !== lockedSource.id) {
        throw new AppError('DATABASE_WRITE_FAILED', 500, 'Knowledge source could not be updated');
      }

      // Step 6: Avoid duplicate document revisions.
      if (latest !== null && latest.contentHash === normalized.contentHash) {
        return createResult('unchanged', updatedSource.id, latest);
      }

      // Step 7: Create the next immutable draft revision.
      const revision = (latest?.revision ?? 0) + 1;

      const document = await documents.insertDraft({
        sourceId: updatedSource.id,
        revision,
        title: normalized.title,
        content: normalized.content,
        contentHash: normalized.contentHash,
        sourceUpdatedAt: input.sourceUpdatedAt,
        metadata: normalized.metadata,
      });

      // Deliberately do not activate the document here.
      // Chunking and embedding must complete first.
      return createResult('created', updatedSource.id, document);
    });
  }
}
