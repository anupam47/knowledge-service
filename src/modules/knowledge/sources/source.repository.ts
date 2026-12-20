import type { PostgresQueryExecutor } from '../../../integrations/postgres/postgres.transaction.js';

import { AppError } from '../../../shared/errors/app-error.js';

import { toKnowledgeSource } from './source.mapper.js';

import type {
  KnowledgeSource,
  SourceIdentity,
  SourceRow,
  SourceUpsertInput,
} from './source.types.js';

const SOURCE_COLUMNS = `
  id,
  source_system,
  entity_type,
  external_id,
  status,
  source_updated_at,
  last_synced_at,
  created_at,
  updated_at
`;

export class SourceRepository {
  constructor(private readonly executor: PostgresQueryExecutor) {}

  /**
   * Must be called inside a PostgreSQL transaction.
   * Ensure the source exists and lock its row until transaction completion.
   */
  async lockForIngestion(input: SourceUpsertInput): Promise<KnowledgeSource> {
    await this.executor.query(
      `
        INSERT INTO knowledge.sources (
          source_system,
          entity_type,
          external_id,
          status,
          source_updated_at
        )
        VALUES ($1, $2, $3, $4, $5)

        ON CONFLICT (
          source_system,
          entity_type,
          external_id
        )
        DO NOTHING
      `,
      [input.sourceSystem, input.entityType, input.externalId, input.status, input.sourceUpdatedAt],
    );

    const result = await this.executor.query<SourceRow>(
      `
        SELECT ${SOURCE_COLUMNS}
        FROM knowledge.sources
        WHERE source_system = $1
          AND entity_type = $2
          AND external_id = $3
        FOR UPDATE
      `,
      [input.sourceSystem, input.entityType, input.externalId],
    );

    const row = result.rows[0];

    if (!row) {
      throw new AppError('DATABASE_WRITE_FAILED', 500, 'Knowledge source could not be locked');
    }

    return toKnowledgeSource(row);
  }

  async upsert(input: SourceUpsertInput): Promise<KnowledgeSource | null> {
    const result = await this.executor.query<SourceRow>(
      `
        INSERT INTO knowledge.sources AS existing (
          source_system,
          entity_type,
          external_id,
          status,
          source_updated_at
        )
        VALUES ($1, $2, $3, $4, $5)

        ON CONFLICT (
          source_system,
          entity_type,
          external_id
        )
        DO UPDATE SET
          status = EXCLUDED.status,
          source_updated_at = EXCLUDED.source_updated_at,
          last_synced_at = CURRENT_TIMESTAMP,
          updated_at = CURRENT_TIMESTAMP

        WHERE
          (
            existing.source_updated_at IS NULL
            AND EXCLUDED.source_updated_at IS NOT NULL
          )
          OR
          EXCLUDED.source_updated_at > existing.source_updated_at
          OR
          (
            existing.source_updated_at
              IS NOT DISTINCT FROM EXCLUDED.source_updated_at
            AND existing.status = EXCLUDED.status
          )

        RETURNING ${SOURCE_COLUMNS}
      `,
      [input.sourceSystem, input.entityType, input.externalId, input.status, input.sourceUpdatedAt],
    );

    const row = result.rows[0];

    return row ? toKnowledgeSource(row) : null;
  }

  async findByIdentity(identity: SourceIdentity): Promise<KnowledgeSource | null> {
    const result = await this.executor.query<SourceRow>(
      `
        SELECT ${SOURCE_COLUMNS}
        FROM knowledge.sources
        WHERE source_system = $1
          AND entity_type = $2
          AND external_id = $3
      `,
      [identity.sourceSystem, identity.entityType, identity.externalId],
    );

    const row = result.rows[0];

    return row ? toKnowledgeSource(row) : null;
  }

  async findByIdForUpdate(id: string): Promise<KnowledgeSource | null> {
    const result = await this.executor.query<SourceRow>(
      `
        SELECT ${SOURCE_COLUMNS}
        FROM knowledge.sources
        WHERE id = $1
        FOR UPDATE
      `,
      [id],
    );

    const row = result.rows[0];

    return row ? toKnowledgeSource(row) : null;
  }

  async findById(id: string): Promise<KnowledgeSource | null> {
    const result = await this.executor.query<SourceRow>(
      `
        SELECT ${SOURCE_COLUMNS}
        FROM knowledge.sources
        WHERE id = $1
      `,
      [id],
    );

    const row = result.rows[0];

    return row ? toKnowledgeSource(row) : null;
  }
}
