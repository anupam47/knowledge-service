import type { Environment } from '../../../config/env.js';

import { EnvironmentError } from '../../../config/env.js';

import { parseEmbeddingEnv } from '../../../config/embedding-env.js';

import { GeminiEmbeddingProvider } from '../../../integrations/embeddings/gemini-embedding.provider.js';

import { GeminiLlmProvider } from '../../../integrations/llm/gemini-llm.provider.js';

import type { PostgresQueryExecutor } from '../../../integrations/postgres/postgres.transaction.js';

import { CatalogClient } from '../../../integrations/taans/catalog.client.js';

import { EmbeddingProfileRepository } from '../embeddings/embedding-profile.repository.js';

import { CatalogRetriever } from '../retrieval/catalog-retriever.js';

import { VectorSearchRepository } from '../retrieval/vector-search.repository.js';

import { RagService } from './rag.service.js';

export function createRagIntegration(
  env: Environment,
  executor: PostgresQueryExecutor,
  input: Record<string, string | undefined> = process.env,
): RagService | undefined {
  const enabled = input.KNOWLEDGE_RAG_ENABLED ?? 'false';

  if (enabled === 'false') {
    return undefined;
  }

  if (enabled !== 'true' || env.NODE_ENV !== 'development') {
    throw new EnvironmentError(['KNOWLEDGE_RAG_ENABLED']);
  }

  const embeddingEnv = parseEmbeddingEnv(input);

  const retriever = new CatalogRetriever(
    new GeminiEmbeddingProvider(embeddingEnv),
    new EmbeddingProfileRepository(executor),
    new VectorSearchRepository(executor),
  );

  const llm = new GeminiLlmProvider(embeddingEnv.GEMINI_API_KEY);

  const catalog = new CatalogClient({
    baseUrl: env.TAANS_CATALOG_BASE_URL,
    timeoutMs: env.TAANS_CATALOG_TIMEOUT_MS,
  });

  return new RagService(retriever, llm, catalog);
}
