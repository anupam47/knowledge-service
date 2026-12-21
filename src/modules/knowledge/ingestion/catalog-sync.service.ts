import type { NormalizedCatalogDocument } from './catalog-document.types.js';

import type { decodeCatalogSnapshot } from '../snapshots/catalog-snapshot.decoder.js';

import type { PostgresDatabase } from '../../../integrations/postgres/postgres.database.js';

import type { CatalogScanResult } from '../../../integrations/taans/catalog-pagination.js';

import type {
  CatalogEntityDto,
  CatalogProductDto,
  CatalogCategoryDto,
  CatalogCategoryListDto,
} from '../../../integrations/taans/catalog.types.js';

import { AppError } from '../../../shared/errors/app-error.js';

import { isRetryableCatalogFailure } from '../events/catalog-retry.policy.js';

import { CatalogSyncJobRepository } from '../jobs/catalog-sync-job.repository.js';

import type { CatalogSyncJob, CatalogSyncJobInput } from '../jobs/catalog-sync-job.types.js';

import { CatalogIngestionService } from './catalog-ingestion.service.js';
import type { CatalogIngestionResult } from './catalog-ingestion.types.js';

import type { CatalogSnapshotService } from '../snapshots/catalog-snapshot.service.js';

export interface CatalogSyncReader {
  scanProducts(): Promise<CatalogScanResult>;

  getCategories(): Promise<CatalogCategoryListDto>;
}

interface SelectedCatalogue {
  products: CatalogProductDto[];

  categories: CatalogCategoryDto[];
}

type SyncDatabase = Pick<PostgresDatabase, 'query' | 'withTransaction'>;

type SyncStage = 'discovery' | 'snapshot' | 'processing';

function inconsistentSelection(): AppError {
  return new AppError('CATALOG_SCAN_INCONSISTENT', 502, 'Catalogue selection is inconsistent');
}

function requireTransition(job: CatalogSyncJob | null): CatalogSyncJob {
  if (job === null) {
    throw new AppError(
      'CATALOG_SYNC_STATE_CONFLICT',
      409,
      'Catalogue synchronization job transition rejected',
    );
  }

  return job;
}

function safeFailureCode(error: unknown, stage: SyncStage): string {
  if (stage === 'snapshot') {
    return 'CATALOG_SYNC_SNAPSHOT_FAILED';
  }

  if (error instanceof AppError) {
    if (isRetryableCatalogFailure(error.code)) {
      return error.code;
    }

    switch (error.code) {
      case 'CATALOG_SCAN_LIMIT_EXCEEDED':
      case 'CATALOG_SCAN_INCONSISTENT':
      case 'CATALOG_SYNC_STATE_CONFLICT':
      case 'CATALOG_ACCESS_DENIED':
      case 'EMBEDDING_PROVIDER_AUTH_FAILED':
      case 'EMBEDDING_PROVIDER_INVALID_RESPONSE':
      case 'EMBEDDING_INPUT_TOO_LARGE':
        return error.code;
    }
  }

  return stage === 'discovery' ? 'CATALOG_SYNC_DISCOVERY_FAILED' : 'CATALOG_SYNC_PROCESSING_FAILED';
}

function assertUniqueEntities(entities: readonly CatalogEntityDto[]): void {
  const seen = new Set<string>();

  for (const entity of entities) {
    const identity = [entity.sourceSystem, entity.entityType, entity.externalId].join(':');

    if (seen.has(identity)) {
      throw inconsistentSelection();
    }

    seen.add(identity);
  }
}

export class CatalogSyncService {
  private readonly jobs: CatalogSyncJobRepository;

  constructor(
    private readonly database: SyncDatabase,

    private readonly reader: CatalogSyncReader,

    private readonly snapshots: Pick<CatalogSnapshotService, 'capture'>,

    private readonly indexDocument?: (documentId: string) => Promise<void>,

    private readonly loadRetrySnapshot?: (
      jobId: string,
    ) => Promise<ReturnType<typeof decodeCatalogSnapshot> | null>,
  ) {
    this.jobs = new CatalogSyncJobRepository(database);
  }

  private async selectCatalogue(input: CatalogSyncJobInput): Promise<SelectedCatalogue> {
    let categories: CatalogCategoryDto[] = [];

    let products: CatalogProductDto[] = [];

    // Fetch categories first when requested.
    if (input.categoryLimit > 0) {
      const response = await this.reader.getCategories();

      if (response.count !== response.items.length) {
        throw inconsistentSelection();
      }

      categories = response.items.slice(0, input.categoryLimit);
    }

    // Reuse the existing bounded pagination coordinator.
    if (input.productLimit > 0) {
      const response = await this.reader.scanProducts();

      if (response.complete !== true || response.totalProducts !== response.items.length) {
        throw inconsistentSelection();
      }

      products = response.items.slice(0, input.productLimit);
    }

    assertUniqueEntities([...categories, ...products]);

    return {
      categories,
      products,
    };
  }

  private async ingestRecord(
    jobId: string,
    entity: CatalogEntityDto | NormalizedCatalogDocument,
  ): Promise<void> {
    let result: CatalogIngestionResult;

    try {
      result = await this.database.withTransaction(async (transaction) => {
        // Reuse the outer transaction rather than
        // opening another transaction.
        const ingestion = new CatalogIngestionService({
          withTransaction: (work) => work(transaction),
        });

        const jobs = new CatalogSyncJobRepository(transaction);

        const result =
          'source' in entity
            ? await ingestion.ingestNormalized(entity)
            : await ingestion.ingest(entity);

        // Source/document writes and job progress
        // must commit or roll back together.
        requireTransition(await jobs.recordOutcome(jobId, result.outcome));

        return result;
      });
    } catch (error: unknown) {
      // A known, malformed catalogue record can be skipped.
      // Its ingestion transaction has already failed.
      if (error instanceof AppError && error.code === 'CATALOG_DOCUMENT_INVALID') {
        requireTransition(await this.jobs.recordOutcome(jobId, 'failed'));

        return;
      }

      // Unknown database errors stop the job.
      // Do not manufacture a failed counter if the
      // transaction commit outcome may be uncertain.
      throw error;
    }

    // Index only accepted documents, outside the ingestion transaction.
    if (this.indexDocument && (result.outcome === 'created' || result.outcome === 'unchanged')) {
      if (result.documentId === null) {
        throw new AppError(
          'CATALOG_SYNC_STATE_CONFLICT',
          409,
          'Accepted catalogue document is unavailable',
        );
      }

      await this.indexDocument(result.documentId);
    }
  }

  async run(input: CatalogSyncJobInput): Promise<CatalogSyncJob> {
    const job = await this.jobs.create(input);

    return this.runClaimedJob(job);
  }

  async runClaimedJob(job: CatalogSyncJob): Promise<CatalogSyncJob> {
    if (job.status !== 'running' || job.selectionReady || job.processedCount !== 0) {
      throw new AppError(
        'CATALOG_SYNC_STATE_CONFLICT',
        409,
        'Catalogue synchronization job is not ready for execution',
      );
    }

    const input: CatalogSyncJobInput = {
      productLimit: job.productLimit,
      categoryLimit: job.categoryLimit,
    };

    let stage: SyncStage = 'discovery';

    let failureCode: string | null = null;

    try {
      stage = 'snapshot';

      const recovered = this.loadRetrySnapshot ? await this.loadRetrySnapshot(job.id) : null;

      if (recovered !== null) {
        requireTransition(
          await this.jobs.setSelection(job.id, {
            productCount: recovered.productCount,
            categoryCount: recovered.categoryCount,
          }),
        );

        stage = 'processing';

        for (const document of recovered.documents) {
          await this.ingestRecord(job.id, document);
        }

        for (let index = 0; index < recovered.rejectedCount; index += 1) {
          requireTransition(await this.jobs.recordOutcome(job.id, 'failed'));
        }
      } else {
        stage = 'discovery';

        const selection = await this.selectCatalogue(input);

        requireTransition(
          await this.jobs.setSelection(job.id, {
            productCount: selection.products.length,
            categoryCount: selection.categories.length,
          }),
        );

        stage = 'snapshot';

        await this.snapshots.capture(job.id, [...selection.categories, ...selection.products]);

        stage = 'processing';

        for (const category of selection.categories) {
          await this.ingestRecord(job.id, category);
        }

        for (const product of selection.products) {
          await this.ingestRecord(job.id, product);
        }
      }
    } catch (error: unknown) {
      failureCode = safeFailureCode(error, stage);
    }

    // PostgreSQL determines the terminal status from
    // the durable counters and safe failure code.
    return requireTransition(await this.jobs.finish(job.id, failureCode));
  }
}
