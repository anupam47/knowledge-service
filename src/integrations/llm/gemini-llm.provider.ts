import { z } from 'zod';

import { AppError } from '../../shared/errors/app-error.js';

import { discardResponseBody, readBoundedJson } from '../../shared/http/bounded-json.js';

import type { LlmGenerationInput, LlmProvider } from './llm.provider.js';

export const GEMINI_GENERATION_MODEL = 'gemini-3.5-flash-lite';

const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_GENERATION_MODEL}:generateContent`;

const REQUEST_TIMEOUT_MS = 30_000;
const MAX_REQUEST_BYTES = 16 * 1024;
const MAX_RESPONSE_BYTES = 64 * 1024;
const MAX_OUTPUT_TOKENS = 512;

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

const MAX_REQUESTS_PER_MINUTE = 10;
const MAX_REQUESTS_PER_DAY = 200;

const generationResponseSchema = z.object({
  candidates: z
    .array(
      z.object({
        finishReason: z.literal('STOP'),

        content: z.object({
          parts: z
            .array(
              z.object({
                text: z.string(),
                thought: z.boolean().optional(),
              }),
            )
            .min(1),
        }),
      }),
    )
    .length(1),
});

function invalidResponse(): AppError {
  return new AppError(
    'LLM_PROVIDER_INVALID_RESPONSE',
    502,
    'Language model returned an invalid response',
  );
}

function unavailable(): AppError {
  return new AppError('LLM_PROVIDER_UNAVAILABLE', 503, 'Language model is temporarily unavailable');
}

function mapHttpError(status: number): AppError {
  if (status === 401 || status === 403) {
    return new AppError('LLM_PROVIDER_AUTH_FAILED', 503, 'Language model authentication failed');
  }

  if (status === 429) {
    return new AppError('LLM_PROVIDER_RATE_LIMITED', 503, 'Language model rate limit exceeded');
  }

  if (status >= 500) {
    return unavailable();
  }

  return new AppError('LLM_PROVIDER_REJECTED', 502, 'Language model rejected the request');
}

export class GeminiLlmProvider implements LlmProvider {
  private requestTimes: number[] = [];

  constructor(
    private readonly apiKey: string,
    private readonly fetcher: typeof fetch = fetch,
    private readonly now: () => number = () => performance.now(),
  ) {
    if (!/^[\x21-\x7e]{10,512}$/u.test(apiKey)) {
      throw new AppError(
        'LLM_CONFIGURATION_INVALID',
        503,
        'Invalid language model API key configuration',
      );
    }
  }

  private reserveRequest(): void {
    const now = this.now();

    this.requestTimes = this.requestTimes.filter((timestamp) => now - timestamp < DAY_MS);

    const requestsLastMinute = this.requestTimes.filter(
      (timestamp) => now - timestamp < MINUTE_MS,
    ).length;

    if (
      requestsLastMinute >= MAX_REQUESTS_PER_MINUTE ||
      this.requestTimes.length >= MAX_REQUESTS_PER_DAY
    ) {
      throw new AppError(
        'LLM_LOCAL_QUOTA_EXCEEDED',
        503,
        'Local language model request budget exceeded',
      );
    }

    this.requestTimes.push(now);
  }

  private assertNotAborted(signal: AbortSignal | undefined, deadline: AbortSignal): void {
    if (signal?.aborted) {
      throw new AppError('LLM_CANCELLED', 503, 'Language model operation was cancelled');
    }

    if (deadline.aborted) {
      throw new AppError(
        'LLM_PROVIDER_TIMEOUT',
        504,
        'Language model exceeded the request deadline',
      );
    }
  }

  async generate(input: LlmGenerationInput, signal?: AbortSignal): Promise<string> {
    if (input.systemInstruction.trim().length === 0 || input.userContent.trim().length === 0) {
      throw new AppError('INVALID_LLM_INPUT', 400, 'Generation input must not be empty');
    }

    const payload = JSON.stringify({
      systemInstruction: {
        parts: [{ text: input.systemInstruction }],
      },

      contents: [
        {
          role: 'user',
          parts: [{ text: input.userContent }],
        },
      ],

      generationConfig: {
        candidateCount: 1,
        maxOutputTokens: MAX_OUTPUT_TOKENS,

        thinkingConfig: {
          thinkingLevel: 'MINIMAL',
        },

        responseMimeType: 'application/json',
        responseJsonSchema: input.responseSchema,
      },
    });

    if (Buffer.byteLength(payload, 'utf8') > MAX_REQUEST_BYTES) {
      throw new AppError(
        'LLM_INPUT_TOO_LARGE',
        400,
        'Generation input exceeds the configured budget',
      );
    }

    const deadline = AbortSignal.timeout(REQUEST_TIMEOUT_MS);

    this.assertNotAborted(signal, deadline);

    const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;

    this.reserveRequest();

    let response: Response;

    try {
      response = await this.fetcher(GEMINI_URL, {
        method: 'POST',

        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'x-goog-api-key': this.apiKey,
        },

        body: payload,
        redirect: 'error',
        signal: requestSignal,
      });
    } catch {
      this.assertNotAborted(signal, deadline);

      throw unavailable();
    }

    if (requestSignal.aborted) {
      discardResponseBody(response);

      this.assertNotAborted(signal, deadline);
    }

    if (!response.ok) {
      discardResponseBody(response);

      throw mapHttpError(response.status);
    }

    let body: unknown;

    try {
      body = await readBoundedJson(response, MAX_RESPONSE_BYTES);
    } catch {
      this.assertNotAborted(signal, deadline);

      throw invalidResponse();
    }

    this.assertNotAborted(signal, deadline);

    const parsed = generationResponseSchema.safeParse(body);

    if (!parsed.success) {
      throw invalidResponse();
    }

    const candidate = parsed.data.candidates[0];

    if (!candidate) {
      throw invalidResponse();
    }

    const text = candidate.content.parts
      .filter((part) => !part.thought)
      .map((part) => part.text)
      .join('');

    if (text.trim().length === 0) {
      throw invalidResponse();
    }

    return text;
  }
}
