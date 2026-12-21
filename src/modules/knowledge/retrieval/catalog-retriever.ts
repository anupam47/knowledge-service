import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';

import type { EmbeddingProvider } from '../../../integrations/embeddings/embedding.provider.js';

import { requireAuthContext } from '../../../shared/authorization/auth-context.js';
import { AppError } from '../../../shared/errors/app-error.js';

import type { EmbeddingProfileRepository } from '../embeddings/embedding-profile.repository.js';

import type { VectorSearchRepository } from './vector-search.repository.js';

import type { VectorSearchInput, VectorSearchResult } from './vector-search.types.js';

const retrievalInputSchema = z
  .object({
    query: z.string().trim().min(1).max(500),

    limit: z.number().int().min(1).max(50).default(5),

    filters: z
      .object({
        entityType: z.enum(['product', 'category']).optional(),
        externalId: z
          .string()
          .regex(/^[0-9a-f]{24}$/u)
          .optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export class CatalogRetriever {
  constructor(
    private readonly provider: EmbeddingProvider,
    private readonly profiles: Pick<EmbeddingProfileRepository, 'findByIdentity'>,
    private readonly repository: Pick<VectorSearchRepository, 'search'>,
  ) {}

  async retrieve(
    authorization: Parameters<typeof requireAuthContext>[0],
    input: unknown,
  ): Promise<{
    query: string;
    chunks: VectorSearchResult[];
  }> {
    requireAuthContext(authorization);

    const parsed = retrievalInputSchema.safeParse(input);

    if (!parsed.success) {
      throw new AppError(
        'INVALID_RETRIEVAL_QUERY',
        400,
        'Invalid catalogue search query or filters',
      );
    }

    const request = parsed.data;

    const expectedProfile = this.provider.profile;

    const profile = await this.profiles.findByIdentity(expectedProfile);

    if (!profile) {
      return {
        query: request.query,
        chunks: [],
      };
    }

    if (!isDeepStrictEqual(profile.configuration, expectedProfile.configuration)) {
      throw new AppError(
        'EMBEDDING_PROFILE_CONFLICT',
        409,
        'Embedding configuration differs from the existing profile',
      );
    }

    const embeddings = await this.provider.embedBatch([
      {
        kind: 'query',
        content: request.query,
      },
    ]);

    const embedding = embeddings[0];

    if (embeddings.length !== 1 || !embedding) {
      throw new AppError(
        'EMBEDDING_PROVIDER_INVALID_RESPONSE',
        502,
        'Query embedding could not be generated',
      );
    }

    requireAuthContext(authorization);

    const filters: NonNullable<VectorSearchInput['filters']> = {};

    if (request.filters?.entityType !== undefined) {
      filters.entityType = request.filters.entityType;
    }

    if (request.filters?.externalId !== undefined) {
      filters.externalId = request.filters.externalId;
    }

    const chunks = await this.repository.search({
      profile: {
        id: profile.id,
        dimensions: profile.dimensions,
      },
      vector: embedding.vector,
      limit: request.limit,
      filters,
    });

    return {
      query: request.query,
      chunks,
    };
  }
}
