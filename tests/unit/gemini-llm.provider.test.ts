import assert from 'node:assert/strict';

import { describe, expect, it, vi } from 'vitest';

import {
  GEMINI_GENERATION_MODEL,
  GeminiLlmProvider,
} from '../../src/integrations/llm/gemini-llm.provider.js';

import type { LlmGenerationInput } from '../../src/integrations/llm/llm.provider.js';

import {
  parseRagAnswer,
  RAG_ANSWER_JSON_SCHEMA,
} from '../../src/modules/knowledge/rag/rag-answer.contract.js';

const API_KEY = 'synthetic-gemini-api-key';

const ANSWER = {
  status: 'answered',
  answer: 'Cotton is suitable for summer.',
  citationIds: ['E1'],
};

const ANSWER_TEXT = JSON.stringify(ANSWER);

const INPUT: LlmGenerationInput = {
  systemInstruction: 'Answer using only provided evidence.',
  userContent: 'Is cotton suitable for summer?',
  responseSchema: RAG_ANSWER_JSON_SCHEMA,
};

function responseWithParts(parts: { text: string; thought?: boolean }[]): Response {
  return new Response(
    JSON.stringify({
      candidates: [
        {
          finishReason: 'STOP',
          content: { parts },
        },
      ],
    }),
    {
      headers: {
        'Content-Type': 'application/json',
      },
    },
  );
}

function createProvider(now?: () => number) {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockImplementation(() => Promise.resolve(responseWithParts([{ text: ANSWER_TEXT }])));

  return {
    fetcher,
    provider: new GeminiLlmProvider(API_KEY, fetcher, now),
  };
}

describe('Gemini LLM provider', () => {
  it('sends bounded structured generation requests', async () => {
    const { provider, fetcher } = createProvider();

    const answer = await provider.generate(INPUT);

    expect(parseRagAnswer(answer)).toEqual(ANSWER);

    const url = fetcher.mock.calls[0]?.[0];
    const request = fetcher.mock.calls[0]?.[1];

    expect(url).toBe(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_GENERATION_MODEL}:generateContent`,
    );

    expect(request?.method).toBe('POST');
    expect(request?.redirect).toBe('error');

    expect(request?.headers).toEqual({
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'x-goog-api-key': API_KEY,
    });

    const requestBody = request?.body;

    assert.ok(typeof requestBody === 'string');

    const parsed: unknown = JSON.parse(requestBody);

    expect(parsed).toEqual({
      systemInstruction: {
        parts: [{ text: INPUT.systemInstruction }],
      },

      contents: [
        {
          role: 'user',
          parts: [{ text: INPUT.userContent }],
        },
      ],

      generationConfig: {
        candidateCount: 1,
        maxOutputTokens: 512,
        thinkingConfig: {
          thinkingLevel: 'MINIMAL',
        },
        responseMimeType: 'application/json',
        responseJsonSchema: RAG_ANSWER_JSON_SCHEMA,
      },
    });

    expect(requestBody).not.toContain(API_KEY);
  });

  it('excludes thought text and combines answer text parts', async () => {
    const { provider, fetcher } = createProvider();

    fetcher.mockResolvedValueOnce(
      responseWithParts([
        {
          thought: true,
          text: 'Internal reasoning',
        },
        { text: ANSWER_TEXT.slice(0, 20) },
        { text: ANSWER_TEXT.slice(20) },
      ]),
    );

    expect(await provider.generate(INPUT)).toBe(ANSWER_TEXT);
  });

  it('rejects invalid API key configuration', () => {
    expect(() => new GeminiLlmProvider('')).toThrow('Invalid language model API key configuration');
  });

  it.each([
    {
      name: 'blank system instruction',
      input: {
        ...INPUT,
        systemInstruction: '   ',
      },
    },
    {
      name: 'blank user content',
      input: {
        ...INPUT,
        userContent: '   ',
      },
    },
  ])('rejects $name', async ({ input }) => {
    const { provider, fetcher } = createProvider();

    await expect(provider.generate(input)).rejects.toMatchObject({
      code: 'INVALID_LLM_INPUT',
    });

    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects oversized request payloads', async () => {
    const { provider, fetcher } = createProvider();

    await expect(
      provider.generate({
        ...INPUT,
        userContent: 'a'.repeat(16 * 1024),
      }),
    ).rejects.toMatchObject({
      code: 'LLM_INPUT_TOO_LARGE',
    });

    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects cancelled requests before fetching', async () => {
    const { provider, fetcher } = createProvider();

    await expect(provider.generate(INPUT, AbortSignal.abort())).rejects.toMatchObject({
      code: 'LLM_CANCELLED',
    });

    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects an expired deadline', async () => {
    const { provider, fetcher } = createProvider();

    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort());

    await expect(provider.generate(INPUT)).rejects.toMatchObject({
      code: 'LLM_PROVIDER_TIMEOUT',
    });

    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    { status: 401, code: 'LLM_PROVIDER_AUTH_FAILED' },
    { status: 403, code: 'LLM_PROVIDER_AUTH_FAILED' },
    { status: 429, code: 'LLM_PROVIDER_RATE_LIMITED' },
    { status: 500, code: 'LLM_PROVIDER_UNAVAILABLE' },
    { status: 400, code: 'LLM_PROVIDER_REJECTED' },
    { status: 302, code: 'LLM_PROVIDER_REJECTED' },
  ])('maps HTTP $status to $code', async ({ status, code }) => {
    const { provider, fetcher } = createProvider();

    fetcher.mockResolvedValueOnce(new Response(null, { status }));

    await expect(provider.generate(INPUT)).rejects.toMatchObject({ code });

    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('maps network failure without automatic retries', async () => {
    const { provider, fetcher } = createProvider();

    fetcher.mockRejectedValueOnce(new Error('Network unavailable'));

    await expect(provider.generate(INPUT)).rejects.toMatchObject({
      code: 'LLM_PROVIDER_UNAVAILABLE',
    });

    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('maps cancellation during a network request', async () => {
    const { provider, fetcher } = createProvider();

    const controller = new AbortController();

    fetcher.mockImplementationOnce(() => {
      controller.abort();

      return Promise.reject(new Error('Cancelled'));
    });

    await expect(provider.generate(INPUT, controller.signal)).rejects.toMatchObject({
      code: 'LLM_CANCELLED',
    });
  });

  it('maps a timeout during a network request', async () => {
    const { provider, fetcher } = createProvider();

    const controller = new AbortController();

    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal);

    fetcher.mockImplementationOnce(() => {
      controller.abort();

      return Promise.reject(new Error('Deadline exceeded'));
    });

    await expect(provider.generate(INPUT)).rejects.toMatchObject({
      code: 'LLM_PROVIDER_TIMEOUT',
    });
  });

  it.each([
    {
      name: 'invalid content type',
      body: '{}',
      contentType: 'text/plain',
    },
    {
      name: 'malformed JSON',
      body: '{invalid',
      contentType: 'application/json',
    },
    {
      name: 'oversized response',
      body: 'x'.repeat(64 * 1024 + 1),
      contentType: 'application/json',
    },
  ])('rejects $name', async ({ body, contentType }) => {
    const { provider, fetcher } = createProvider();

    fetcher.mockResolvedValueOnce(
      new Response(body, {
        headers: {
          'Content-Type': contentType,
        },
      }),
    );

    await expect(provider.generate(INPUT)).rejects.toMatchObject({
      code: 'LLM_PROVIDER_INVALID_RESPONSE',
    });
  });

  it.each([
    {
      name: 'missing candidates',
      body: {},
    },
    {
      name: 'multiple candidates',
      body: {
        candidates: [
          {
            finishReason: 'STOP',
            content: {
              parts: [{ text: ANSWER_TEXT }],
            },
          },
          {
            finishReason: 'STOP',
            content: {
              parts: [{ text: ANSWER_TEXT }],
            },
          },
        ],
      },
    },
    {
      name: 'truncated generation',
      body: {
        candidates: [
          {
            finishReason: 'MAX_TOKENS',
            content: {
              parts: [{ text: ANSWER_TEXT }],
            },
          },
        ],
      },
    },
    {
      name: 'missing content parts',
      body: {
        candidates: [
          {
            finishReason: 'STOP',
            content: {},
          },
        ],
      },
    },
    {
      name: 'thought-only response',
      body: {
        candidates: [
          {
            finishReason: 'STOP',
            content: {
              parts: [
                {
                  thought: true,
                  text: 'Internal reasoning',
                },
              ],
            },
          },
        ],
      },
    },
    {
      name: 'blank response',
      body: {
        candidates: [
          {
            finishReason: 'STOP',
            content: {
              parts: [{ text: '   ' }],
            },
          },
        ],
      },
    },
  ])('rejects $name', async ({ body }) => {
    const { provider, fetcher } = createProvider();

    fetcher.mockResolvedValueOnce(
      new Response(JSON.stringify(body), {
        headers: {
          'Content-Type': 'application/json',
        },
      }),
    );

    await expect(provider.generate(INPUT)).rejects.toMatchObject({
      code: 'LLM_PROVIDER_INVALID_RESPONSE',
    });
  });

  it('enforces the local rolling minute limit', async () => {
    let now = 0;

    const { provider, fetcher } = createProvider(() => now);

    for (let i = 0; i < 10; i += 1) {
      await provider.generate(INPUT);
    }

    await expect(provider.generate(INPUT)).rejects.toMatchObject({
      code: 'LLM_LOCAL_QUOTA_EXCEEDED',
    });

    expect(fetcher).toHaveBeenCalledTimes(10);

    now += 60_000;

    await provider.generate(INPUT);

    expect(fetcher).toHaveBeenCalledTimes(11);
  });

  it('enforces the local rolling daily limit', async () => {
    let now = 0;

    const { provider, fetcher } = createProvider(() => now);

    for (let minute = 0; minute < 20; minute += 1) {
      for (let request = 0; request < 10; request += 1) {
        await provider.generate(INPUT);
      }

      now += 60_000;
    }

    await expect(provider.generate(INPUT)).rejects.toMatchObject({
      code: 'LLM_LOCAL_QUOTA_EXCEEDED',
    });

    expect(fetcher).toHaveBeenCalledTimes(200);

    now += 24 * 60 * 60_000;

    await provider.generate(INPUT);

    expect(fetcher).toHaveBeenCalledTimes(201);
  });

  it('counts failed provider requests towards the quota', async () => {
    const { provider, fetcher } = createProvider(() => 0);

    fetcher.mockRejectedValue(new Error('Network unavailable'));

    for (let i = 0; i < 10; i += 1) {
      await expect(provider.generate(INPUT)).rejects.toMatchObject({
        code: 'LLM_PROVIDER_UNAVAILABLE',
      });
    }

    await expect(provider.generate(INPUT)).rejects.toMatchObject({
      code: 'LLM_LOCAL_QUOTA_EXCEEDED',
    });

    expect(fetcher).toHaveBeenCalledTimes(10);
  });
});
