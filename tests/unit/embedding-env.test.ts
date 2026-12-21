import { describe, expect, it } from 'vitest';

import { EnvironmentError } from '../../src/config/env.js';

import { parseEmbeddingEnv } from '../../src/config/embedding-env.js';

const validInput = {
  GEMINI_API_KEY: 'synthetic-embedding-test-key',
};

describe('Embedding environment configuration', () => {
  it('applies conservative embedding defaults', () => {
    expect(parseEmbeddingEnv(validInput)).toEqual({
      GEMINI_API_KEY: 'synthetic-embedding-test-key',
      GEMINI_EMBEDDING_TIMEOUT_MS: 15000,
      GEMINI_EMBEDDING_MAX_BATCH_SIZE: 8,
      GEMINI_EMBEDDING_MAX_INPUT_BYTES: 8192,
      GEMINI_EMBEDDING_MAX_INPUT_TOKENS: 2048,
      GEMINI_EMBEDDING_REQUESTS_PER_MINUTE: 20,
      GEMINI_EMBEDDING_TOKENS_PER_MINUTE: 10000,
      GEMINI_EMBEDDING_REQUESTS_PER_DAY: 200,
    });
  });

  it('accepts explicit supported configuration', () => {
    const environment = parseEmbeddingEnv({
      ...validInput,
      GEMINI_EMBEDDING_TIMEOUT_MS: '10000',
      GEMINI_EMBEDDING_MAX_BATCH_SIZE: '4',
      GEMINI_EMBEDDING_MAX_INPUT_BYTES: '4096',
      GEMINI_EMBEDDING_MAX_INPUT_TOKENS: '1024',
      GEMINI_EMBEDDING_REQUESTS_PER_MINUTE: '10',
      GEMINI_EMBEDDING_TOKENS_PER_MINUTE: '5000',
      GEMINI_EMBEDDING_REQUESTS_PER_DAY: '100',
    });

    expect(environment.GEMINI_EMBEDDING_TIMEOUT_MS).toBe(10000);
    expect(environment.GEMINI_EMBEDDING_MAX_BATCH_SIZE).toBe(4);
    expect(environment.GEMINI_EMBEDDING_MAX_INPUT_BYTES).toBe(4096);
    expect(environment.GEMINI_EMBEDDING_MAX_INPUT_TOKENS).toBe(1024);
    expect(environment.GEMINI_EMBEDDING_REQUESTS_PER_MINUTE).toBe(10);
    expect(environment.GEMINI_EMBEDDING_TOKENS_PER_MINUTE).toBe(5000);
    expect(environment.GEMINI_EMBEDDING_REQUESTS_PER_DAY).toBe(100);
  });

  it('requires an API key', () => {
    expect(() => parseEmbeddingEnv({})).toThrow(EnvironmentError);
  });

  it.each(['', 'short', 'invalid key with spaces', 'invalid-key\nwith-newline', 'x'.repeat(513)])(
    'rejects invalid API credentials',
    (value) => {
      expect(() =>
        parseEmbeddingEnv({
          GEMINI_API_KEY: value,
        }),
      ).toThrow(EnvironmentError);
    },
  );

  it.each([
    {
      key: 'GEMINI_EMBEDDING_TIMEOUT_MS',
      value: '99',
    },
    {
      key: 'GEMINI_EMBEDDING_TIMEOUT_MS',
      value: '60001',
    },
    {
      key: 'GEMINI_EMBEDDING_MAX_BATCH_SIZE',
      value: '0',
    },
    {
      key: 'GEMINI_EMBEDDING_MAX_BATCH_SIZE',
      value: '17',
    },
    {
      key: 'GEMINI_EMBEDDING_MAX_BATCH_SIZE',
      value: '1.5',
    },
    {
      key: 'GEMINI_EMBEDDING_MAX_INPUT_BYTES',
      value: '255',
    },
    {
      key: 'GEMINI_EMBEDDING_MAX_INPUT_BYTES',
      value: '16385',
    },
    {
      key: 'GEMINI_EMBEDDING_MAX_INPUT_TOKENS',
      value: '0',
    },
    {
      key: 'GEMINI_EMBEDDING_MAX_INPUT_TOKENS',
      value: '4097',
    },
    {
      key: 'GEMINI_EMBEDDING_REQUESTS_PER_MINUTE',
      value: '101',
    },
    {
      key: 'GEMINI_EMBEDDING_TOKENS_PER_MINUTE',
      value: '30001',
    },
    {
      key: 'GEMINI_EMBEDDING_REQUESTS_PER_DAY',
      value: '1001',
    },
    {
      key: 'GEMINI_EMBEDDING_REQUESTS_PER_DAY',
      value: 'Infinity',
    },
    {
      key: 'GEMINI_EMBEDDING_REQUESTS_PER_DAY',
      value: 'invalid',
    },
    {
      key: 'GEMINI_EMBEDDING_REQUESTS_PER_DAY',
      value: '',
    },
  ])('rejects invalid setting $key=$value', ({ key, value }) => {
    expect(() =>
      parseEmbeddingEnv({
        ...validInput,
        [key]: value,
      }),
    ).toThrow(EnvironmentError);
  });

  it('rejects input budgets above the minute token budget', () => {
    expect(() =>
      parseEmbeddingEnv({
        ...validInput,
        GEMINI_EMBEDDING_MAX_INPUT_TOKENS: '2048',
        GEMINI_EMBEDDING_TOKENS_PER_MINUTE: '1024',
      }),
    ).toThrow(EnvironmentError);
  });

  it('does not expose credentials in validation errors', () => {
    const secret = 'private-test-credential with spaces';

    try {
      parseEmbeddingEnv({
        GEMINI_API_KEY: secret,
      });

      throw new Error('Expected configuration failure');
    } catch (error: unknown) {
      if (!(error instanceof EnvironmentError)) {
        throw error;
      }

      expect(error.fields).toEqual(['GEMINI_API_KEY']);
      expect(error.message).not.toContain(secret);
      expect(JSON.stringify(error)).not.toContain(secret);
    }
  });
});
