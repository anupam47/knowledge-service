import type { QueryResult, QueryResultRow } from 'pg';

import { describe, expect, it } from 'vitest';

import { parseEnv } from '../../src/config/env.js';

import type { PostgresQueryExecutor } from '../../src/integrations/postgres/postgres.transaction.js';

import { createRagIntegration } from '../../src/modules/knowledge/rag/rag.integration.js';

import { RagService } from '../../src/modules/knowledge/rag/rag.service.js';

class NeverQueryExecutor implements PostgresQueryExecutor {
  query<Row extends QueryResultRow>(): Promise<QueryResult<Row>> {
    return Promise.reject(new Error('Database query during integration construction'));
  }
}

const DEVELOPMENT_ENV = parseEnv({
  NODE_ENV: 'development',
});

const API_KEY = 'synthetic-gemini-api-key';

describe('RAG runtime integration', () => {
  it('disables RAG by default without requiring an API key', () => {
    expect(createRagIntegration(DEVELOPMENT_ENV, new NeverQueryExecutor(), {})).toBeUndefined();
  });

  it('supports explicitly disabled RAG', () => {
    expect(
      createRagIntegration(DEVELOPMENT_ENV, new NeverQueryExecutor(), {
        KNOWLEDGE_RAG_ENABLED: 'false',
      }),
    ).toBeUndefined();
  });

  it('rejects invalid RAG activation configuration', () => {
    expect(() =>
      createRagIntegration(DEVELOPMENT_ENV, new NeverQueryExecutor(), {
        KNOWLEDGE_RAG_ENABLED: 'invalid',
      }),
    ).toThrow('Invalid environment configuration');
  });

  it.each(['test', 'production'] as const)('rejects live RAG activation in %s', (nodeEnv) => {
    const env = {
      ...DEVELOPMENT_ENV,
      NODE_ENV: nodeEnv,
    };

    expect(() =>
      createRagIntegration(env, new NeverQueryExecutor(), {
        KNOWLEDGE_RAG_ENABLED: 'true',
        GEMINI_API_KEY: API_KEY,
      }),
    ).toThrow('Invalid environment configuration');
  });

  it('requires an API key when RAG is enabled', () => {
    expect(() =>
      createRagIntegration(DEVELOPMENT_ENV, new NeverQueryExecutor(), {
        KNOWLEDGE_RAG_ENABLED: 'true',
      }),
    ).toThrow('Invalid environment configuration');
  });

  it('constructs the development RAG service using existing dependencies', () => {
    const integration = createRagIntegration(DEVELOPMENT_ENV, new NeverQueryExecutor(), {
      KNOWLEDGE_RAG_ENABLED: 'true',
      GEMINI_API_KEY: API_KEY,
    });

    expect(integration).toBeInstanceOf(RagService);
  });
});
