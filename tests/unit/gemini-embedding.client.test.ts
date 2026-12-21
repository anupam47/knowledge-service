import { describe, expect, it, vi } from 'vitest';

import { parseEmbeddingEnv } from '../../src/config/embedding-env.js';

import { GeminiEmbeddingClient } from '../../src/integrations/embeddings/gemini-embedding.client.js';

const config = parseEmbeddingEnv({
  GEMINI_API_KEY: 'synthetic-embedding-test-key',
});

const modelUrl = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-2';

const text = 'title: Cotton shirt | text: Comfortable cotton fabric';

function createVector(): number[] {
  return [1, ...Array.from({ length: 767 }, () => 0)];
}

function createEmbeddingResponse(vector = createVector(), tokenCount = 16): Response {
  return Response.json({
    embedding: {
      values: vector,
    },

    usageMetadata: {
      promptTokenCount: tokenCount,
    },
  });
}

describe('Gemini embedding HTTP client', () => {
  it('counts tokens using the selected model', async () => {
    const fetcher = vi.fn<typeof fetch>();

    fetcher.mockResolvedValueOnce(Response.json({ totalTokens: 16 }));

    const client = new GeminiEmbeddingClient(config, fetcher);

    await expect(client.countTokens(text)).resolves.toBe(16);

    expect(fetcher).toHaveBeenCalledTimes(1);

    const call = fetcher.mock.calls[0];

    expect(call?.[0]).toBe(`${modelUrl}:countTokens`);

    expect(call?.[1]?.method).toBe('POST');
    expect(call?.[1]?.redirect).toBe('error');

    const headers = new Headers(call?.[1]?.headers);

    expect(headers.get('x-goog-api-key')).toBe(config.GEMINI_API_KEY);

    expect(headers.get('content-type')).toBe('application/json');

    expect(call?.[1]?.body).toBe(
      JSON.stringify({
        contents: [
          {
            parts: [{ text }],
          },
        ],
      }),
    );
  });

  it('generates a compatible embedding', async () => {
    const fetcher = vi.fn<typeof fetch>();

    fetcher.mockResolvedValueOnce(createEmbeddingResponse());

    const client = new GeminiEmbeddingClient(config, fetcher);

    const result = await client.embedText(text, 16);

    expect(result.vector).toEqual(createVector());
    expect(result.vector).toHaveLength(768);
    expect(result.inputTokenCount).toBe(16);

    const call = fetcher.mock.calls[0];

    expect(call?.[0]).toBe(`${modelUrl}:embedContent`);

    expect(call?.[1]?.body).toBe(
      JSON.stringify({
        model: 'models/gemini-embedding-2',

        content: {
          parts: [{ text }],
        },

        outputDimensionality: 768,
      }),
    );
  });

  it.each([
    { totalTokens: 0 },
    { totalTokens: -1 },
    { totalTokens: 1.5 },
    { totalTokens: '16' },
    {},
  ])('rejects invalid token-count responses', async (body) => {
    const fetcher = vi.fn<typeof fetch>();

    fetcher.mockResolvedValueOnce(Response.json(body));

    const client = new GeminiEmbeddingClient(config, fetcher);

    await expect(client.countTokens(text)).rejects.toMatchObject({
      code: 'EMBEDDING_PROVIDER_INVALID_RESPONSE',
      statusCode: 502,
    });
  });

  it('rejects model input above the token budget', async () => {
    const fetcher = vi.fn<typeof fetch>();

    fetcher.mockResolvedValueOnce(Response.json({ totalTokens: 2049 }));

    const client = new GeminiEmbeddingClient(config, fetcher);

    await expect(client.countTokens(text)).rejects.toMatchObject({
      code: 'EMBEDDING_INPUT_TOO_LARGE',
    });
  });

  it.each(['', ' ', '\n'])('rejects blank input before HTTP', async (input) => {
    const fetcher = vi.fn<typeof fetch>();

    const client = new GeminiEmbeddingClient(config, fetcher);

    await expect(client.countTokens(input)).rejects.toMatchObject({
      code: 'INVALID_EMBEDDING_INPUT',
    });

    expect(fetcher).not.toHaveBeenCalled();
  });

  it('enforces the UTF-8 byte budget', async () => {
    const fetcher = vi.fn<typeof fetch>();

    const client = new GeminiEmbeddingClient(config, fetcher);

    await expect(client.countTokens('😀'.repeat(2049))).rejects.toMatchObject({
      code: 'EMBEDDING_INPUT_TOO_LARGE',
    });

    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([0, -1, 1.5, Infinity, NaN])(
    'rejects invalid expected token counts',
    async (tokenCount) => {
      const fetcher = vi.fn<typeof fetch>();

      const client = new GeminiEmbeddingClient(config, fetcher);

      await expect(client.embedText(text, tokenCount)).rejects.toMatchObject({
        code: 'INVALID_EMBEDDING_INPUT',
      });

      expect(fetcher).not.toHaveBeenCalled();
    },
  );

  it('rejects oversized embedding requests before HTTP', async () => {
    const fetcher = vi.fn<typeof fetch>();

    const client = new GeminiEmbeddingClient(config, fetcher);

    await expect(client.embedText(text, 2049)).rejects.toMatchObject({
      code: 'EMBEDDING_INPUT_TOO_LARGE',
    });

    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects incompatible vector dimensions', async () => {
    const fetcher = vi.fn<typeof fetch>();

    fetcher.mockResolvedValueOnce(createEmbeddingResponse([1, 0, 0]));

    const client = new GeminiEmbeddingClient(config, fetcher);

    await expect(client.embedText(text, 16)).rejects.toMatchObject({
      code: 'EMBEDDING_PROVIDER_INVALID_RESPONSE',
    });
  });

  it('rejects zero vectors', async () => {
    const fetcher = vi.fn<typeof fetch>();

    fetcher.mockResolvedValueOnce(createEmbeddingResponse(Array.from({ length: 768 }, () => 0)));

    const client = new GeminiEmbeddingClient(config, fetcher);

    await expect(client.embedText(text, 16)).rejects.toMatchObject({
      code: 'EMBEDDING_PROVIDER_INVALID_RESPONSE',
    });
  });

  it('rejects non-normalized vectors', async () => {
    const fetcher = vi.fn<typeof fetch>();

    const vector = createVector();

    vector[0] = 2;

    fetcher.mockResolvedValueOnce(createEmbeddingResponse(vector));

    const client = new GeminiEmbeddingClient(config, fetcher);

    await expect(client.embedText(text, 16)).rejects.toMatchObject({
      code: 'EMBEDDING_PROVIDER_INVALID_RESPONSE',
    });
  });

  it('rejects mismatched reported token usage', async () => {
    const fetcher = vi.fn<typeof fetch>();

    fetcher.mockResolvedValueOnce(createEmbeddingResponse(createVector(), 15));

    const client = new GeminiEmbeddingClient(config, fetcher);

    await expect(client.embedText(text, 16)).rejects.toMatchObject({
      code: 'EMBEDDING_PROVIDER_INVALID_RESPONSE',
    });
  });

  it('rejects missing usage metadata', async () => {
    const fetcher = vi.fn<typeof fetch>();

    fetcher.mockResolvedValueOnce(
      Response.json({
        embedding: {
          values: createVector(),
        },
      }),
    );

    const client = new GeminiEmbeddingClient(config, fetcher);

    await expect(client.embedText(text, 16)).rejects.toMatchObject({
      code: 'EMBEDDING_PROVIDER_INVALID_RESPONSE',
    });
  });

  it.each([
    {
      status: 401,
      code: 'EMBEDDING_PROVIDER_AUTH_FAILED',
    },
    {
      status: 403,
      code: 'EMBEDDING_PROVIDER_AUTH_FAILED',
    },
    {
      status: 429,
      code: 'EMBEDDING_PROVIDER_RATE_LIMITED',
    },
    {
      status: 500,
      code: 'EMBEDDING_PROVIDER_UNAVAILABLE',
    },
    {
      status: 503,
      code: 'EMBEDDING_PROVIDER_UNAVAILABLE',
    },
    {
      status: 400,
      code: 'EMBEDDING_PROVIDER_REJECTED',
    },
    {
      status: 404,
      code: 'EMBEDDING_PROVIDER_REJECTED',
    },
  ])('maps provider HTTP $status safely', async ({ status, code }) => {
    const fetcher = vi.fn<typeof fetch>();

    fetcher.mockResolvedValueOnce(
      Response.json(
        {
          message: 'Private upstream error details',
        },
        { status },
      ),
    );

    const client = new GeminiEmbeddingClient(config, fetcher);

    await expect(client.countTokens(text)).rejects.toMatchObject({ code });
  });

  it('rejects malformed JSON', async () => {
    const fetcher = vi.fn<typeof fetch>();

    fetcher.mockResolvedValueOnce(
      new Response('{invalid-json', {
        headers: {
          'Content-Type': 'application/json',
        },
      }),
    );

    const client = new GeminiEmbeddingClient(config, fetcher);

    await expect(client.countTokens(text)).rejects.toMatchObject({
      code: 'EMBEDDING_PROVIDER_INVALID_RESPONSE',
    });
  });

  it('rejects oversized provider responses', async () => {
    const fetcher = vi.fn<typeof fetch>();

    fetcher.mockResolvedValueOnce(
      Response.json({
        totalTokens: 16,
        padding: 'x'.repeat(70 * 1024),
      }),
    );

    const client = new GeminiEmbeddingClient(config, fetcher);

    await expect(client.countTokens(text)).rejects.toMatchObject({
      code: 'EMBEDDING_PROVIDER_INVALID_RESPONSE',
    });
  });

  it('maps network errors without exposing raw details', async () => {
    const fetcher = vi.fn<typeof fetch>();

    fetcher.mockRejectedValueOnce(new Error(`Private credential: ${config.GEMINI_API_KEY}`));

    const client = new GeminiEmbeddingClient(config, fetcher);

    await expect(client.countTokens(text)).rejects.toMatchObject({
      code: 'EMBEDDING_PROVIDER_UNAVAILABLE',
      message: 'Embedding provider is temporarily unavailable',
    });
  });

  it('rejects requests cancelled before HTTP', async () => {
    const fetcher = vi.fn<typeof fetch>();

    const client = new GeminiEmbeddingClient(config, fetcher);

    const controller = new AbortController();

    controller.abort();

    await expect(client.countTokens(text, controller.signal)).rejects.toMatchObject({
      code: 'EMBEDDING_CANCELLED',
    });

    expect(fetcher).not.toHaveBeenCalled();
  });

  it('maps request timeout safely', async () => {
    const fetcher = vi.fn<typeof fetch>();

    fetcher.mockImplementationOnce(
      (_url, options) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = options?.signal;

          signal?.addEventListener(
            'abort',
            () => {
              reject(new Error('Aborted'));
            },
            { once: true },
          );
        }),
    );

    const client = new GeminiEmbeddingClient(
      {
        ...config,
        GEMINI_EMBEDDING_TIMEOUT_MS: 100,
      },
      fetcher,
    );

    await expect(client.countTokens(text)).rejects.toMatchObject({
      code: 'EMBEDDING_PROVIDER_TIMEOUT',
      statusCode: 504,
    });
  });

  it('maps cancellation during HTTP', async () => {
    const fetcher = vi.fn<typeof fetch>();

    fetcher.mockImplementationOnce(
      (_url, options) =>
        new Promise<Response>((_resolve, reject) => {
          options?.signal?.addEventListener(
            'abort',
            () => {
              reject(new Error('Cancelled'));
            },
            { once: true },
          );
        }),
    );

    const client = new GeminiEmbeddingClient(config, fetcher);

    const controller = new AbortController();

    const pending = expect(client.countTokens(text, controller.signal)).rejects.toMatchObject({
      code: 'EMBEDDING_CANCELLED',
    });

    controller.abort();

    await pending;
  });
});
