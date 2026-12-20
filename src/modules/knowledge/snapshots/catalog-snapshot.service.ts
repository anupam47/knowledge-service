import type { CatalogEntityDto } from '../../../integrations/taans/catalog.types.js';

import type { SnapshotStorage } from '../../../integrations/storage/snapshot-storage.types.js';

import { AppError } from '../../../shared/errors/app-error.js';

import { buildCatalogSnapshot, serializeCatalogSnapshot } from './catalog-snapshot.builder.js';

import type { CatalogSnapshotRepository } from './catalog-snapshot.repository.js';

import type { CatalogSnapshotRecord } from './catalog-snapshot.types.js';

type SnapshotRepository = Pick<CatalogSnapshotRepository, 'create' | 'findByJobId'>;

export interface VerifiedCatalogSnapshot {
  record: CatalogSnapshotRecord;
  bytes: Uint8Array;
}

export class CatalogSnapshotService {
  constructor(
    private readonly storage: SnapshotStorage,
    private readonly repository: SnapshotRepository,
  ) {}

  async capture(
    jobId: string,
    entities: readonly CatalogEntityDto[],
  ): Promise<CatalogSnapshotRecord> {
    const snapshot = buildCatalogSnapshot(jobId, entities);

    const bytes = serializeCatalogSnapshot(snapshot);

    const reference = await this.storage.put(jobId, bytes);

    return this.repository.create(jobId, reference);
  }

  async readVerified(jobId: string): Promise<VerifiedCatalogSnapshot | null> {
    const record = await this.repository.findByJobId(jobId);

    if (record === null) {
      return null;
    }

    const bytes = await this.storage.get(record.reference);

    if (bytes === null) {
      throw new AppError(
        'CATALOG_SNAPSHOT_MISSING',
        500,
        'Stored catalogue snapshot is unavailable',
      );
    }

    return {
      record,
      bytes,
    };
  }
}
