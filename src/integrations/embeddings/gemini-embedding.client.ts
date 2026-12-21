import { z } from 'zod';

import type { EmbeddingEnvironment } from '../../config/embedding-env.js';

import { AppError } from '../../shared/errors/app-error.js';

import { readBoundedJson } from '../../shared/http/bounded-json.js';

import type { EmbeddingResult } from './embedding.provider.js';

import { GEMINI_EMBEDDING_DIMENSIONS, GEMINI_EMBEDDING_MODEL } from './gemini-embedding.profile.js';

const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';

const MAX_RESPONSE_BYTES = 64 * 1024;

const MAX_NORM_DEVIATION = 0.01;

type GeminiOperation = 'countTokens' | 'embedContent';

const tokenCountSchema = z.object({
  totalTokens: z.number().int().positive(),
});

const embeddingResponseSchema = z.object({
  embedding: z.object({
    values: z.array(z.number().finite()).length(GEMINI_EMBEDDING_DIMENSIONS),
  }),

  usageMetadata: z.object({
    promptTokenCount: z.number().int().positive(),
  }),
});

function invalidResponse(): AppError {
  return new AppError(
    'EMBEDDING_PROVIDER_INVALID_RESPONSE',
    502,
    'Embedding provider returned an invalid response',
  );
}

function unavailable(): AppError {
  return new AppError(
    'EMBEDDING_PROVIDER_UNAVAILABLE',
    503,
    'Embedding provider is temporarily unavailable',
  );
}

function cancelled(): AppError {
  return new AppError('EMBEDDING_CANCELLED', 503, 'Embedding operation was cancelled');
}

function timeout(): AppError {
  return new AppError(
    'EMBEDDING_PROVIDER_TIMEOUT',
    504,
    'Embedding provider exceeded the request deadline',
  );
}

function inputTooLarge(): AppError {
  return new AppError(
    'EMBEDDING_INPUT_TOO_LARGE',
    400,
    'Embedding input exceeds the configured budget',
  );
}

function mapHttpError(status: number): AppError {
  if (status === 401 || status === 403) {
    return new AppError(
      'EMBEDDING_PROVIDER_AUTH_FAILED',
      503,
      'Embedding provider authentication failed',
    );
  }

  if (status === 429) {
    return new AppError(
      'EMBEDDING_PROVIDER_RATE_LIMITED',
      503,
      'Embedding provider rate limit exceeded',
    );
  }

  if (status >= 500) {
    return unavailable();
  }

  return new AppError(
    'EMBEDDING_PROVIDER_REJECTED',
    502,
    'Embedding provider rejected the request',
  );
}

export class GeminiEmbeddingClient {
  constructor(
    private readonly config: EmbeddingEnvironment,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  private validateText(text: string): void {
    if (text.trim().length === 0) {
      throw new AppError('INVALID_EMBEDDING_INPUT', 400, 'Embedding input must not be empty');
    }

    if (Buffer.byteLength(text, 'utf8') > this.config.GEMINI_EMBEDDING_MAX_INPUT_BYTES) {
      throw inputTooLarge();
    }
  }

  private assertNotAborted(signal: AbortSignal | undefined, deadline: AbortSignal): void {
    if (signal?.aborted) {
      throw cancelled();
    }

    if (deadline.aborted) {
      throw timeout();
    }
  }

  private async requestJson(
    operation: GeminiOperation,
    payload: object,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const deadline = AbortSignal.timeout(this.config.GEMINI_EMBEDDING_TIMEOUT_MS);

    this.assertNotAborted(signal, deadline);

    const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;

    const url = `${GEMINI_BASE_URL}/${GEMINI_EMBEDDING_MODEL}:${operation}`;

    let response: Response;

    try {
      response = await this.fetcher(url, {
        method: 'POST',

        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'x-goog-api-key': this.config.GEMINI_API_KEY,
        },

        body: JSON.stringify(payload),

        redirect: 'error',

        signal: requestSignal,
      });
    } catch {
      this.assertNotAborted(signal, deadline);

      throw unavailable();
    }

    if (requestSignal.aborted) {
      void response.body?.cancel().catch(() => undefined);

      this.assertNotAborted(signal, deadline);
    }

    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);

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

    return body;
  }

  async countTokens(text: string, signal?: AbortSignal): Promise<number> {
    this.validateText(text);

    const body = await this.requestJson(
      'countTokens',
      {
        contents: [
          {
            parts: [{ text }],
          },
        ],
      },
      signal,
    );

    const parsed = tokenCountSchema.safeParse(body);

    if (!parsed.success) {
      throw invalidResponse();
    }

    const tokenCount = parsed.data.totalTokens;

    if (tokenCount > this.config.GEMINI_EMBEDDING_MAX_INPUT_TOKENS) {
      throw inputTooLarge();
    }

    return tokenCount;
  }

  async embedText(
    text: string,
    expectedTokenCount: number,
    signal?: AbortSignal,
  ): Promise<EmbeddingResult> {
    this.validateText(text);

    if (!Number.isSafeInteger(expectedTokenCount) || expectedTokenCount < 1) {
      throw new AppError(
        'INVALID_EMBEDDING_INPUT',
        400,
        'Expected token count must be a positive integer',
      );
    }

    if (expectedTokenCount > this.config.GEMINI_EMBEDDING_MAX_INPUT_TOKENS) {
      throw inputTooLarge();
    }

    const body = await this.requestJson(
      'embedContent',
      {
        model: `models/${GEMINI_EMBEDDING_MODEL}`,

        content: {
          parts: [{ text }],
        },

        outputDimensionality: GEMINI_EMBEDDING_DIMENSIONS,
      },
      signal,
    );

    const parsed = embeddingResponseSchema.safeParse(body);

    if (!parsed.success) {
      throw invalidResponse();
    }

    const vector = parsed.data.embedding.values;

    const reportedTokenCount = parsed.data.usageMetadata.promptTokenCount;

    if (reportedTokenCount !== expectedTokenCount) {
      throw invalidResponse();
    }

    const norm = Math.hypot(...vector);

    if (!Number.isFinite(norm) || Math.abs(norm - 1) > MAX_NORM_DEVIATION) {
      throw invalidResponse();
    }

    return {
      vector,
      inputTokenCount: reportedTokenCount,
    };
  }
}
