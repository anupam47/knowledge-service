import { describe, expect, it, vi } from 'vitest';

import type { AuthContext } from '../../src/integrations/auth/auth.contract.js';

import type {
  EmbeddingProvider,
  EmbeddingResult,
} from '../../src/integrations/embeddings/embedding.provider.js';

import type { EmbeddingProfileRepository } from '../../src/modules/knowledge/embeddings/embedding-profile.repository.js';

import type {
  CreateEmbeddingProfileInput,
  EmbeddingProfile,
} from '../../src/modules/knowledge/embeddings/embedding.types.js';

import { CatalogRetriever } from '../../src/modules/knowledge/retrieval/catalog-retriever.js';

import type { VectorSearchRepository } from '../../src/modules/knowledge/retrieval/vector-search.repository.js';

import type { VectorSearchResult } from '../../src/modules/knowledge/retrieval/vector-search.types.js';

import { AppError } from '../../src/shared/errors/app-error.js';

const PROFILE_INPUT: CreateEmbeddingProfileInput = {
  provider: 'verification',
  model: 'test-embedding',
  dimensions: 3,
  configurationVersion: 1,

  configuration: {
    similarityMetric: 'cosine',
  },
};

const PROFILE: EmbeddingProfile = {
  ...PROFILE_INPUT,
  id: '30000000-0000-4000-8000-000000000001',
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
};

const EMBEDDING: EmbeddingResult = {
  vector: [1, 0, 0],
  inputTokenCount: 3,
};

const EXTERNAL_ID = 'a'.repeat(24);

const CHUNK: VectorSearchResult = {
  chunkId: '20000000-0000-4000-8000-000000000001',
  documentId: '10000000-0000-4000-8000-000000000001',
  sourceId: '40000000-0000-4000-8000-000000000001',
  sourceSystem: 'taans',
  entityType: 'product',
  externalId: EXTERNAL_ID,
  title: 'Cotton Shirt',
  chunkIndex: 0,
  content: 'Comfortable cotton clothing for summer.',
  cosineDistance: 0.2,
  cosineSimilarity: 0.8,
};

function createAuthContext(): AuthContext {
  return {
    userId: 'b'.repeat(24),
    sessionId: '50000000-0000-4000-8000-000000000001',
    role: 'customer',
    permissions: [],
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  };
}

function createTestRetriever() {
  const findByIdentity = vi
    .fn<EmbeddingProfileRepository['findByIdentity']>()
    .mockResolvedValue(PROFILE);

  const embedBatch = vi.fn<EmbeddingProvider['embedBatch']>().mockResolvedValue([EMBEDDING]);

  const search = vi.fn<VectorSearchRepository['search']>().mockResolvedValue([CHUNK]);

  const provider: EmbeddingProvider = {
    profile: PROFILE_INPUT,
    embedBatch,
  };

  const retriever = new CatalogRetriever(provider, { findByIdentity }, { search });

  return {
    retriever,
    findByIdentity,
    embedBatch,
    search,
  };
}

describe('Catalogue retriever', () => {
  it('embeds an authenticated query and retrieves filtered evidence', async () => {
    const { retriever, findByIdentity, embedBatch, search } = createTestRetriever();

    const result = await retriever.retrieve(
      { authContext: createAuthContext() },
      {
        query: '  comfortable cotton clothing  ',
        limit: 3,
        filters: {
          entityType: 'product',
          externalId: EXTERNAL_ID,
        },
      },
    );

    expect(findByIdentity).toHaveBeenCalledWith(PROFILE_INPUT);

    expect(embedBatch).toHaveBeenCalledWith([
      {
        kind: 'query',
        content: 'comfortable cotton clothing',
      },
    ]);

    expect(search).toHaveBeenCalledWith({
      profile: {
        id: PROFILE.id,
        dimensions: PROFILE.dimensions,
      },
      vector: EMBEDDING.vector,
      limit: 3,
      filters: {
        entityType: 'product',
        externalId: EXTERNAL_ID,
      },
    });

    expect(result).toEqual({
      query: 'comfortable cotton clothing',
      chunks: [CHUNK],
    });
  });

  it('uses the default limit and preserves empty search results', async () => {
    const { retriever, search } = createTestRetriever();

    search.mockResolvedValue([]);

    await expect(
      retriever.retrieve({ authContext: createAuthContext() }, { query: 'cotton' }),
    ).resolves.toEqual({
      query: 'cotton',
      chunks: [],
    });

    expect(search).toHaveBeenCalledWith({
      profile: {
        id: PROFILE.id,
        dimensions: PROFILE.dimensions,
      },
      vector: EMBEDDING.vector,
      limit: 5,
      filters: {},
    });
  });

  it('rejects missing authentication before any dependency call', async () => {
    const { retriever, findByIdentity, embedBatch, search } = createTestRetriever();

    await expect(retriever.retrieve({}, { query: 'cotton' })).rejects.toMatchObject({
      code: 'AUTH_REQUIRED',
    });

    expect(findByIdentity).not.toHaveBeenCalled();
    expect(embedBatch).not.toHaveBeenCalled();
    expect(search).not.toHaveBeenCalled();
  });

  it('rejects expired authentication', async () => {
    const { retriever, findByIdentity, embedBatch, search } = createTestRetriever();

    await expect(
      retriever.retrieve(
        {
          authContext: {
            ...createAuthContext(),
            expiresAt: new Date(Date.now() - 1000).toISOString(),
          },
        },
        { query: 'cotton' },
      ),
    ).rejects.toMatchObject({
      code: 'AUTH_SESSION_EXPIRED',
    });

    expect(findByIdentity).not.toHaveBeenCalled();
    expect(embedBatch).not.toHaveBeenCalled();
    expect(search).not.toHaveBeenCalled();
  });

  it.each([
    { name: 'blank query', input: { query: '   ' } },
    { name: 'oversized query', input: { query: 'a'.repeat(501) } },
    { name: 'non-string query', input: { query: 123 } },
    { name: 'zero limit', input: { query: 'cotton', limit: 0 } },
    { name: 'excessive limit', input: { query: 'cotton', limit: 51 } },
    { name: 'fractional limit', input: { query: 'cotton', limit: 1.5 } },
    {
      name: 'invalid entity type',
      input: {
        query: 'cotton',
        filters: { entityType: 'user' },
      },
    },
    {
      name: 'invalid external identity',
      input: {
        query: 'cotton',
        filters: { externalId: 'invalid' },
      },
    },
    {
      name: 'client-controlled access scope',
      input: {
        query: 'cotton',
        accessScope: 'private',
      },
    },
    {
      name: 'client-controlled embedding profile',
      input: {
        query: 'cotton',
        profile: 'arbitrary-profile',
      },
    },
  ])('rejects $name before dependency calls', async ({ input }) => {
    const { retriever, findByIdentity, embedBatch, search } = createTestRetriever();

    await expect(
      retriever.retrieve({ authContext: createAuthContext() }, input),
    ).rejects.toMatchObject({
      code: 'INVALID_RETRIEVAL_QUERY',
    });

    expect(findByIdentity).not.toHaveBeenCalled();
    expect(embedBatch).not.toHaveBeenCalled();
    expect(search).not.toHaveBeenCalled();
  });

  it('returns no evidence without inference when the profile is missing', async () => {
    const { retriever, findByIdentity, embedBatch, search } = createTestRetriever();

    findByIdentity.mockResolvedValue(null);

    await expect(
      retriever.retrieve({ authContext: createAuthContext() }, { query: 'cotton' }),
    ).resolves.toEqual({
      query: 'cotton',
      chunks: [],
    });

    expect(embedBatch).not.toHaveBeenCalled();
    expect(search).not.toHaveBeenCalled();
  });

  it('rejects an incompatible embedding configuration', async () => {
    const { retriever, findByIdentity, embedBatch, search } = createTestRetriever();

    findByIdentity.mockResolvedValue({
      ...PROFILE,
      configuration: {
        similarityMetric: 'different',
      },
    });

    await expect(
      retriever.retrieve({ authContext: createAuthContext() }, { query: 'cotton' }),
    ).rejects.toMatchObject({
      code: 'EMBEDDING_PROFILE_CONFLICT',
    });

    expect(embedBatch).not.toHaveBeenCalled();
    expect(search).not.toHaveBeenCalled();
  });

  it.each([
    { name: 'missing embedding', results: [] },
    {
      name: 'multiple embeddings',
      results: [EMBEDDING, EMBEDDING],
    },
  ])('rejects $name', async ({ results }) => {
    const { retriever, embedBatch, search } = createTestRetriever();

    embedBatch.mockResolvedValue(results);

    await expect(
      retriever.retrieve({ authContext: createAuthContext() }, { query: 'cotton' }),
    ).rejects.toMatchObject({
      code: 'EMBEDDING_PROVIDER_INVALID_RESPONSE',
    });

    expect(search).not.toHaveBeenCalled();
  });

  it('propagates provider failure without querying the vector database', async () => {
    const { retriever, embedBatch, search } = createTestRetriever();

    const failure = new AppError(
      'EMBEDDING_PROVIDER_UNAVAILABLE',
      503,
      'Embedding provider unavailable',
    );

    embedBatch.mockRejectedValue(failure);

    await expect(
      retriever.retrieve({ authContext: createAuthContext() }, { query: 'cotton' }),
    ).rejects.toBe(failure);

    expect(search).not.toHaveBeenCalled();
  });
});
