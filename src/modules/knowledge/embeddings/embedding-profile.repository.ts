import type { PostgresQueryExecutor } from '../../../integrations/postgres/postgres.transaction.js';
import { AppError } from '../../../shared/errors/app-error.js';

import { toEmbeddingProfile } from './embedding.mapper.js';

import type {
  CreateEmbeddingProfileInput,
  EmbeddingProfile,
  EmbeddingProfileIdentity,
  EmbeddingProfileRow,
} from './embedding.types.js';

const PROFILE_COLUMNS = `
  id,
  provider,
  model,
  dimensions,
  configuration_version,
  configuration,
  created_at
`;

export class EmbeddingProfileRepository {
  constructor(private readonly executor: PostgresQueryExecutor) {}

  async getOrCreate(input: CreateEmbeddingProfileInput): Promise<EmbeddingProfile> {
    const result = await this.executor.query<EmbeddingProfileRow>(
      `
        INSERT INTO knowledge.embedding_profiles AS existing (
          provider,
          model,
          dimensions,
          configuration_version,
          configuration
        )
        VALUES ($1, $2, $3, $4, $5::jsonb)
        ON CONFLICT (
          provider,
          model,
          dimensions,
          configuration_version
        )
        DO UPDATE SET
          configuration = EXCLUDED.configuration
        WHERE existing.configuration = EXCLUDED.configuration
        RETURNING ${PROFILE_COLUMNS}
      `,
      [
        input.provider,
        input.model,
        input.dimensions,
        input.configurationVersion,
        JSON.stringify(input.configuration),
      ],
    );

    const row = result.rows[0];

    if (!row) {
      throw new AppError(
        'EMBEDDING_PROFILE_CONFLICT',
        409,
        'Embedding configuration differs from the existing profile',
      );
    }

    return toEmbeddingProfile(row);
  }

  async findById(id: string): Promise<EmbeddingProfile | null> {
    const result = await this.executor.query<EmbeddingProfileRow>(
      `
        SELECT ${PROFILE_COLUMNS}
        FROM knowledge.embedding_profiles
        WHERE id = $1
      `,
      [id],
    );

    const row = result.rows[0];

    return row ? toEmbeddingProfile(row) : null;
  }

  async findByIdentity(identity: EmbeddingProfileIdentity): Promise<EmbeddingProfile | null> {
    const result = await this.executor.query<EmbeddingProfileRow>(
      `
        SELECT ${PROFILE_COLUMNS}
        FROM knowledge.embedding_profiles
        WHERE provider = $1
          AND model = $2
          AND dimensions = $3
          AND configuration_version = $4
      `,
      [identity.provider, identity.model, identity.dimensions, identity.configurationVersion],
    );

    const row = result.rows[0];

    return row ? toEmbeddingProfile(row) : null;
  }
}
