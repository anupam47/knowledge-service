import type { PostgresQueryExecutor } from '../../../integrations/postgres/postgres.transaction.js';
import { AppError } from '../../../shared/errors/app-error.js';

import { serializeVector } from '../embeddings/vector.codec.js';
import { toVectorSearchResult } from './vector-search.mapper.js';

import type {
  VectorSearchInput,
  VectorSearchResult,
  VectorSearchRow,
} from './vector-search.types.js';

const DEFAULT_SEARCH_LIMIT = 5;
const MAX_SEARCH_LIMIT = 50;

export class VectorSearchRepository {
  constructor(private readonly executor: PostgresQueryExecutor) {}

  async search(input: VectorSearchInput): Promise<VectorSearchResult[]> {
    const limit = input.limit ?? DEFAULT_SEARCH_LIMIT;

    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_SEARCH_LIMIT) {
      throw new AppError(
        'INVALID_VECTOR_SEARCH_LIMIT',
        400,
        'Vector search limit must be between 1 and 50',
      );
    }

    const vector = serializeVector(input.vector, input.profile.dimensions);

    const result = await this.executor.query<VectorSearchRow>(
      `
        SELECT
          c.id AS chunk_id,
          d.id AS document_id,
          s.id AS source_id,
          s.source_system,
          s.entity_type,
          s.external_id,
          d.title,
          c.chunk_index,
          c.content,
          e.embedding OPERATOR(public.<=>)
            $3::public.vector AS cosine_distance
        FROM knowledge.chunk_embeddings AS e
        INNER JOIN knowledge.document_chunks AS c
          ON c.id = e.chunk_id
        INNER JOIN knowledge.documents AS d
          ON d.id = c.document_id
        INNER JOIN knowledge.sources AS s
          ON s.id = d.source_id
        WHERE e.profile_id = $1
          AND e.dimensions = $2
          AND d.is_current = TRUE
          AND s.status = 'active'
          AND (c.metadata->>'accessScope') = 'authenticated_catalog'
          AND ($5::text IS NULL OR s.entity_type = $5::text)
          AND ($6::text IS NULL OR s.external_id = $6::text)
        ORDER BY cosine_distance ASC, c.id ASC
        LIMIT $4
      `,
      [
        input.profile.id,
        input.profile.dimensions,
        vector,
        limit,
        input.filters?.entityType ?? null,
        input.filters?.externalId ?? null,
      ],
    );

    return result.rows.map(toVectorSearchResult);
  }
}
