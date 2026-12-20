import type { SnapshotReference } from '../../../integrations/storage/snapshot-storage.types.js';

import type { PostgresQueryExecutor } from '../../../integrations/postgres/postgres.transaction.js';

import { AppError } from '../../../shared/errors/app-error.js';

import type { CatalogSnapshotRecord, CatalogSnapshotRow } from './catalog-snapshot.types.js';

const SNAPSHOT_COLUMNS = `
  job_id,
  storage_provider,
  storage_key,
  size_bytes,
  sha256,
  created_at
`;

function toSnapshotRecord(row: CatalogSnapshotRow): CatalogSnapshotRecord {
  return {
    jobId: row.job_id,

    storageProvider: row.storage_provider,

    reference: {
      key: row.storage_key,
      sizeBytes: row.size_bytes,
      sha256: row.sha256,
    },

    createdAt: row.created_at,
  };
}

export class CatalogSnapshotRepository {
  constructor(private readonly executor: PostgresQueryExecutor) {}

  async create(jobId: string, reference: SnapshotReference): Promise<CatalogSnapshotRecord> {
    const result = await this.executor.query<CatalogSnapshotRow>(
      `
          INSERT INTO knowledge.catalog_sync_snapshots (
            job_id,
            storage_key,
            size_bytes,
            sha256
          )
          VALUES ($1, $2, $3, $4)

          RETURNING ${SNAPSHOT_COLUMNS}
        `,
      [jobId, reference.key, reference.sizeBytes, reference.sha256],
    );

    const row = result.rows[0];

    if (!row) {
      throw new AppError(
        'DATABASE_WRITE_FAILED',
        500,
        'Catalogue snapshot reference could not be stored',
      );
    }

    return toSnapshotRecord(row);
  }

  async findByJobId(jobId: string): Promise<CatalogSnapshotRecord | null> {
    const result = await this.executor.query<CatalogSnapshotRow>(
      `
          SELECT ${SNAPSHOT_COLUMNS}
          FROM knowledge.catalog_sync_snapshots
          WHERE job_id = $1
        `,
      [jobId],
    );

    const row = result.rows[0];

    return row ? toSnapshotRecord(row) : null;
  }
}
