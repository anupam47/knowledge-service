import assert from 'node:assert/strict';

import { describe, expect, it, vi } from 'vitest';

import type { AuthContext } from '../../src/integrations/auth/auth.contract.js';

import type { LlmProvider } from '../../src/integrations/llm/llm.provider.js';

import type { CatalogClient } from '../../src/integrations/taans/catalog.client.js';

import type { CatalogProductDto } from '../../src/integrations/taans/catalog.types.js';

import type { CatalogRetriever } from '../../src/modules/knowledge/retrieval/catalog-retriever.js';

import type { VectorSearchResult } from '../../src/modules/knowledge/retrieval/vector-search.types.js';

import { RagService } from '../../src/modules/knowledge/rag/rag.service.js';

import { AppError } from '../../src/shared/errors/app-error.js';

const PRODUCT_ID = 'a'.repeat(24);

const CHUNK: VectorSearchResult = {
  chunkId: '20000000-0000-4000-8000-000000000001',
  documentId: '10000000-0000-4000-8000-000000000001',
  sourceId: '40000000-0000-4000-8000-000000000001',
  sourceSystem: 'taans',
  entityType: 'product',
  externalId: PRODUCT_ID,
  title: 'Cotton Shirt',
  chunkIndex: 0,
  content: 'Lightweight cotton clothing suitable for summer.',
  cosineDistance: 0.2,
  cosineSimilarity: 0.8,
};

const ANSWER = {
  status: 'answered',
  answer: 'The cotton shirt is suitable for summer.',
  citationIds: ['E1'],
};

function createAuthorization(): {
  authContext: AuthContext;
} {
  return {
    authContext: {
      userId: 'b'.repeat(24),
      sessionId: '50000000-0000-4000-8000-000000000001',
      role: 'customer',
      permissions: [],
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    },
  };
}

function createProduct(): CatalogProductDto {
  return {
    sourceSystem: 'taans',
    entityType: 'product',
    externalId: PRODUCT_ID,
    sourceUpdatedAt: '2026-01-01T10:00:00.000Z',
    status: 'active',

    knowledge: {
      name: 'Cotton Shirt',
      slug: 'cotton-shirt',
      description: 'Cotton clothing',
      shortDescription: null,
      brand: null,
      category: null,
      subCategoryIds: [],
      tags: [],

      attributes: {
        colors: [],
        sizes: [],
        materials: [],
      },

      variantOptions: [],
    },

    commerce: {
      price: 999,
      salePrice: 799,
      currency: 'INR',
      stock: 12,
      variants: [],
    },
  };
}

function createService() {
  const retrieve = vi.fn<CatalogRetriever['retrieve']>().mockResolvedValue({
    query: 'cotton',
    chunks: [CHUNK],
  });

  const generate = vi.fn<LlmProvider['generate']>().mockResolvedValue(JSON.stringify(ANSWER));

  const getProductsPage = vi.fn<CatalogClient['getProductsPage']>().mockResolvedValue({
    page: 1,
    pageSize: 100,
    totalProducts: 1,
    totalPages: 1,
    count: 1,
    items: [createProduct()],
  });

  const service = new RagService({ retrieve }, { generate }, { getProductsPage });

  return {
    service,
    retrieve,
    generate,
    getProductsPage,
  };
}

describe('Core RAG service', () => {
  it('generates a validated grounded answer without a commerce lookup', async () => {
    const { service, retrieve, generate, getProductsPage } = createService();

    const authorization = createAuthorization();

    const input = { query: 'cotton' };

    const result = await service.answer(authorization, input);

    expect(retrieve).toHaveBeenCalledWith(authorization, input);

    expect(generate).toHaveBeenCalledTimes(1);

    expect(getProductsPage).not.toHaveBeenCalled();

    expect(result.status).toBe('answered');
    expect(result.answer).toBe(ANSWER.answer);
    expect(result.citations[0]?.chunkId).toBe(CHUNK.chunkId);
    expect(result.commerce).toBeNull();
  });

  it.each([
    {
      name: 'empty retrieval',
      chunks: [],
    },
    {
      name: 'low-relevance retrieval',
      chunks: [
        {
          ...CHUNK,
          cosineDistance: 0.8,
          cosineSimilarity: 0.2,
        },
      ],
    },
  ])('skips generation for $name', async ({ chunks }) => {
    const { service, retrieve, generate, getProductsPage } = createService();

    retrieve.mockResolvedValue({
      query: 'cotton',
      chunks,
    });

    const result = await service.answer(createAuthorization(), { query: 'cotton' }, true);

    expect(result.status).toBe('insufficient_evidence');
    expect(result.citations).toEqual([]);
    expect(result.commerce).toBeNull();

    expect(generate).not.toHaveBeenCalled();
    expect(getProductsPage).not.toHaveBeenCalled();
  });

  it('includes verified live facts when commerce lookup is requested', async () => {
    const { service, generate, getProductsPage } = createService();

    generate.mockResolvedValue(
      JSON.stringify({
        status: 'answered',
        answer: 'The verified sale price is INR 799.',
        citationIds: ['E1'],
      }),
    );

    const result = await service.answer(createAuthorization(), { query: 'cotton' }, true);

    expect(getProductsPage).toHaveBeenCalledWith(1, 100);

    expect(result.status).toBe('answered');

    const fact = result.commerce?.facts[0];

    assert.ok(fact);

    expect(fact.salePrice).toBe(799);
    expect(fact.stock).toBe(12);

    const request = generate.mock.calls[0]?.[0];

    assert.ok(request);

    const payload: unknown = JSON.parse(request.userContent);

    expect(payload).toMatchObject({
      verifiedCommerceFacts: [
        {
          citationId: 'E1',
          price: 999,
          salePrice: 799,
          currency: 'INR',
          stock: 12,
          verifiedAt: fact.verifiedAt,
        },
      ],
    });

    expect(result.citations[0]?.externalId).toBe(PRODUCT_ID);
  });

  it('preserves uncertainty when live commerce is unavailable', async () => {
    const { service, generate, getProductsPage } = createService();

    getProductsPage.mockRejectedValue(
      new AppError('CATALOG_SERVICE_UNAVAILABLE', 503, 'Catalogue unavailable'),
    );

    generate.mockResolvedValue(
      JSON.stringify({
        status: 'insufficient_evidence',
        answer: 'The current stock could not be verified.',
        citationIds: [],
      }),
    );

    const result = await service.answer(createAuthorization(), { query: 'cotton' }, true);

    expect(result.status).toBe('insufficient_evidence');
    expect(result.citations).toEqual([]);

    expect(result.commerce).toEqual({
      facts: [],
      unavailableProductIds: [PRODUCT_ID],
    });

    const request = generate.mock.calls[0]?.[0];

    assert.ok(request);

    expect(request.userContent).not.toContain('verifiedCommerceFacts');
  });

  it('rejects an invalid model response', async () => {
    const { service, generate } = createService();

    generate.mockResolvedValue('invalid JSON');

    await expect(service.answer(createAuthorization(), { query: 'cotton' })).rejects.toMatchObject({
      code: 'LLM_PROVIDER_INVALID_RESPONSE',
    });
  });

  it('rejects a citation outside the provided context', async () => {
    const { service, generate } = createService();

    generate.mockResolvedValue(
      JSON.stringify({
        ...ANSWER,
        citationIds: ['E2'],
      }),
    );

    await expect(service.answer(createAuthorization(), { query: 'cotton' })).rejects.toMatchObject({
      code: 'RAG_INVALID_CITATION',
    });
  });

  it('propagates generation failure', async () => {
    const { service, generate } = createService();

    const failure = new AppError('LLM_PROVIDER_UNAVAILABLE', 503, 'Language model unavailable');

    generate.mockRejectedValue(failure);

    await expect(service.answer(createAuthorization(), { query: 'cotton' })).rejects.toBe(failure);
  });
});
