import { describe, expect, it, vi } from 'vitest';

import { parseEmbeddingEnv } from '../../src/config/embedding-env.js';

import { EmbeddingQuota } from '../../src/integrations/embeddings/embedding-quota.js';

import type {
  EmbeddingInput,
  EmbeddingResult,
} from '../../src/integrations/embeddings/embedding.provider.js';

import type { GeminiEmbeddingClient } from '../../src/integrations/embeddings/gemini-embedding.client.js';

import { GeminiEmbeddingProvider } from '../../src/integrations/embeddings/gemini-embedding.provider.js';

const config = parseEmbeddingEnv({
  GEMINI_API_KEY: 'synthetic-embedding-test-key',
});

const document: EmbeddingInput = {
  kind: 'document',
  title: 'Cotton T-shirt',
  content: 'Comfortable cotton fabric',
};

const query: EmbeddingInput = {
  kind: 'query',
  content: 'Comfortable summer clothes',
};

function createHarness() {
  const countTokens = vi.fn<GeminiEmbeddingClient['countTokens']>();

  const embedText = vi.fn<GeminiEmbeddingClient['embedText']>();

  countTokens.mockResolvedValue(16);

  const result: EmbeddingResult = {
    vector: [1, ...Array.from({ length: 767 }, () => 0)],
    inputTokenCount: 16,
  };

  embedText.mockResolvedValue(result);

  const quota = new EmbeddingQuota(config);

  const provider = new GeminiEmbeddingProvider(
    config,
    {
      countTokens,
      embedText,
    },
    quota,
  );

  return {
    provider,
    quota,
    countTokens,
    embedText,
    result,
  };
}

describe('Gemini embedding provider', () => {
  it('exposes the selected embedding profile', () => {
    const { provider } = createHarness();

    expect(provider.profile.model).toBe('gemini-embedding-2');

    expect(provider.profile.dimensions).toBe(768);

    expect(provider.profile.configurationVersion).toBe(1);
  });

  it('returns an empty batch without HTTP requests', async () => {
    const { provider, countTokens, embedText } = createHarness();

    await expect(provider.embedBatch([])).resolves.toEqual([]);

    expect(countTokens).not.toHaveBeenCalled();
    expect(embedText).not.toHaveBeenCalled();
  });

  it('formats and embeds a document', async () => {
    const { provider, countTokens, embedText, result } = createHarness();

    await expect(provider.embedBatch([document])).resolves.toEqual([result]);

    const expected = 'title: Cotton T-shirt | text: Comfortable cotton fabric';

    expect(countTokens).toHaveBeenCalledWith(expected, undefined);

    expect(embedText).toHaveBeenCalledWith(expected, 16, undefined);
  });

  it('formats and embeds a retrieval query', async () => {
    const { provider, embedText } = createHarness();

    await provider.embedBatch([query]);

    expect(embedText).toHaveBeenCalledWith(
      'task: search result | query: Comfortable summer clothes',
      16,
      undefined,
    );
  });

  it('preflights all inputs before generating vectors', async () => {
    const { provider, countTokens, embedText } = createHarness();

    const calls: string[] = [];

    countTokens.mockImplementation(async () => {
      calls.push('count');

      return Promise.resolve(16);
    });

    embedText.mockImplementation(async () => {
      calls.push('embed');

      return Promise.resolve({
        vector: [1, ...Array.from({ length: 767 }, () => 0)],
        inputTokenCount: 16,
      });
    });

    await provider.embedBatch([document, query]);

    expect(calls).toEqual(['count', 'count', 'embed', 'embed']);
  });

  it('preserves the original batch order', async () => {
    const { provider, embedText, result } = createHarness();

    const second: EmbeddingResult = {
      vector: [0, 1, ...Array.from({ length: 766 }, () => 0)],
      inputTokenCount: 16,
    };

    embedText.mockResolvedValueOnce(result).mockResolvedValueOnce(second);

    await expect(provider.embedBatch([document, query])).resolves.toEqual([result, second]);
  });

  it('accounts for counting and embedding requests', async () => {
    const { provider, quota } = createHarness();

    await provider.embedBatch([document, query]);

    expect(quota.getUsage()).toEqual({
      requestsLastMinute: 4,
      tokensLastMinute: 32,
      requestsLastDay: 4,
    });
  });

  it('rejects oversized batches before HTTP', async () => {
    const { provider, countTokens } = createHarness();

    await expect(
      provider.embedBatch(Array.from({ length: 9 }, () => document)),
    ).rejects.toMatchObject({
      code: 'INVALID_EMBEDDING_BATCH',
    });

    expect(countTokens).not.toHaveBeenCalled();
  });

  it('validates every input before HTTP', async () => {
    const { provider, countTokens } = createHarness();

    await expect(
      provider.embedBatch([
        document,
        {
          kind: 'query',
          content: ' ',
        },
      ]),
    ).rejects.toMatchObject({
      code: 'INVALID_EMBEDDING_INPUT',
    });

    expect(countTokens).not.toHaveBeenCalled();
  });

  it('rejects oversized formatted input before HTTP', async () => {
    const { provider, countTokens } = createHarness();

    await expect(
      provider.embedBatch([
        {
          kind: 'query',
          content: 'x'.repeat(8193),
        },
      ]),
    ).rejects.toMatchObject({
      code: 'EMBEDDING_INPUT_TOO_LARGE',
    });

    expect(countTokens).not.toHaveBeenCalled();
  });

  it('prevents embedding when token preflight fails', async () => {
    const { provider, countTokens, embedText } = createHarness();

    countTokens
      .mockResolvedValueOnce(16)
      .mockRejectedValueOnce(new Error('Token preflight failure'));

    await expect(provider.embedBatch([document, query])).rejects.toThrow('Token preflight failure');

    expect(embedText).not.toHaveBeenCalled();
  });

  it('rejects invalid token-count results', async () => {
    const { provider, countTokens, embedText } = createHarness();

    countTokens.mockResolvedValueOnce(0);

    await expect(provider.embedBatch([document])).rejects.toMatchObject({
      code: 'EMBEDDING_PROVIDER_INVALID_RESPONSE',
    });

    expect(embedText).not.toHaveBeenCalled();
  });

  it('rejects over-budget token counts', async () => {
    const { provider, countTokens, embedText } = createHarness();

    countTokens.mockResolvedValueOnce(2049);

    await expect(provider.embedBatch([document])).rejects.toMatchObject({
      code: 'EMBEDDING_INPUT_TOO_LARGE',
    });

    expect(embedText).not.toHaveBeenCalled();
  });

  it('checks total token capacity before embedding', async () => {
    const { provider, countTokens, embedText } = createHarness();

    countTokens.mockResolvedValue(2048);

    await expect(
      provider.embedBatch(Array.from({ length: 6 }, () => document)),
    ).rejects.toMatchObject({
      code: 'EMBEDDING_LOCAL_QUOTA_EXCEEDED',
    });

    expect(embedText).not.toHaveBeenCalled();
  });

  it('does not return a partial failed batch', async () => {
    const { provider, embedText, result } = createHarness();

    embedText
      .mockResolvedValueOnce(result)
      .mockRejectedValueOnce(new Error('Embedding request failed'));

    await expect(provider.embedBatch([document, query])).rejects.toThrow(
      'Embedding request failed',
    );

    expect(embedText).toHaveBeenCalledTimes(2);
  });

  it('retains quota usage after provider failure', async () => {
    const { provider, embedText, quota } = createHarness();

    embedText.mockRejectedValueOnce(new Error('Provider unavailable'));

    await expect(provider.embedBatch([document])).rejects.toThrow('Provider unavailable');

    expect(quota.getUsage()).toEqual({
      requestsLastMinute: 2,
      tokensLastMinute: 16,
      requestsLastDay: 2,
    });
  });

  it('releases the in-flight guard after failure', async () => {
    const { provider, embedText, result } = createHarness();

    embedText.mockRejectedValueOnce(new Error('Temporary failure'));

    await expect(provider.embedBatch([document])).rejects.toThrow('Temporary failure');

    await expect(provider.embedBatch([document])).resolves.toEqual([result]);
  });

  it('rejects incompatible embedding results', async () => {
    const { provider, embedText } = createHarness();

    embedText.mockResolvedValueOnce({
      vector: [1, 0],
      inputTokenCount: 16,
    });

    await expect(provider.embedBatch([document])).rejects.toMatchObject({
      code: 'EMBEDDING_PROVIDER_INVALID_RESPONSE',
    });
  });

  it('rejects a concurrent batch', async () => {
    const { provider, countTokens } = createHarness();

    let release: (value: number) => void = () => {
      throw new Error('Promise not initialized');
    };

    countTokens.mockImplementationOnce(
      () =>
        new Promise<number>((resolve) => {
          release = resolve;
        }),
    );

    const first = provider.embedBatch([document]);

    try {
      await expect(provider.embedBatch([query])).rejects.toMatchObject({
        code: 'EMBEDDING_PROVIDER_BUSY',
      });
    } finally {
      release(16);

      await first;
    }
  });

  it('rejects a previously cancelled batch', async () => {
    const { provider, countTokens } = createHarness();

    const controller = new AbortController();

    controller.abort();

    await expect(provider.embedBatch([document], controller.signal)).rejects.toMatchObject({
      code: 'EMBEDDING_CANCELLED',
    });

    expect(countTokens).not.toHaveBeenCalled();
  });

  it('stops after cancellation during token counting', async () => {
    const { provider, countTokens, embedText } = createHarness();

    const controller = new AbortController();

    countTokens.mockImplementationOnce(async () => {
      controller.abort();

      return Promise.resolve(16);
    });

    await expect(provider.embedBatch([document, query], controller.signal)).rejects.toMatchObject({
      code: 'EMBEDDING_CANCELLED',
    });

    expect(countTokens).toHaveBeenCalledTimes(1);

    expect(embedText).not.toHaveBeenCalled();
  });
});
