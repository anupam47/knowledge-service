import type { PostgresQueryExecutor } from '../../../integrations/postgres/postgres.transaction.js';

import { AppError } from '../../../shared/errors/app-error.js';

export interface ChunkCandidateSelection {
  entityType: 'all' | 'product' | 'category';

  limit: number;

  includeExisting: boolean;
}

export interface ChunkCandidate {
  documentId: string;

  entityType: 'product' | 'category';

  revision: number;
}

interface ChunkCandidateRow {
  document_id: string;

  entity_type: 'product' | 'category';

  revision: number;
}

export class ChunkCandidateRepository {
  constructor(private readonly executor: PostgresQueryExecutor) {}

  async findCandidates(selection: ChunkCandidateSelection): Promise<ChunkCandidate[]> {
    if (
      !Number.isSafeInteger(selection.limit) ||
      selection.limit < 1 ||
      selection.limit > 100 ||
      (selection.entityType !== 'all' &&
        selection.entityType !== 'product' &&
        selection.entityType !== 'category') ||
      typeof selection.includeExisting !== 'boolean'
    ) {
      throw new AppError('CHUNK_SELECTION_INVALID', 400, 'Invalid chunk candidate selection');
    }

    const result = await this.executor.query<ChunkCandidateRow>(
      `
          SELECT
            latest.id AS document_id,
            s.entity_type,
            latest.revision

          FROM knowledge.sources AS s

          JOIN LATERAL (
            SELECT
              d.id,
              d.revision,
              d.is_current
            FROM knowledge.documents AS d
            WHERE d.source_id = s.id
            ORDER BY d.revision DESC
            LIMIT 1
          ) AS latest ON TRUE

          WHERE s.source_system = 'taans'
            AND s.status = 'active'
            AND latest.is_current = FALSE

            AND (
              $1::text IS NULL
              OR s.entity_type = $1
            )

            AND (
              $3::boolean
              OR NOT EXISTS (
                SELECT 1
                FROM knowledge.document_chunks AS c
                WHERE c.document_id = latest.id
              )
            )

          ORDER BY
            s.entity_type,
            s.external_id

          LIMIT $2
        `,
      [
        selection.entityType === 'all' ? null : selection.entityType,

        selection.limit,

        selection.includeExisting,
      ],
    );

    return result.rows.map((row) => ({
      documentId: row.document_id,

      entityType: row.entity_type,

      revision: row.revision,
    }));
  }
}
