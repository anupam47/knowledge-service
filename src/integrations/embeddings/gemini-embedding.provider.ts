import type { EmbeddingEnvironment } from '../../config/embedding-env.js';

import { AppError } from '../../shared/errors/app-error.js';

import type { CreateEmbeddingProfileInput } from '../../modules/knowledge/embeddings/embedding.types.js';

import type { EmbeddingInput, EmbeddingProvider, EmbeddingResult } from './embedding.provider.js';

import { EmbeddingQuota } from './embedding-quota.js';

import { GeminiEmbeddingClient } from './gemini-embedding.client.js';

import {
  createGeminiEmbeddingProfile,
  formatGeminiEmbeddingInput,
  GEMINI_EMBEDDING_DIMENSIONS,
} from './gemini-embedding.profile.js';

type GeminiClientPort = Pick<GeminiEmbeddingClient, 'countTokens' | 'embedText'>;

interface PreparedInput {
  text: string;
  tokenCount: number;
}

function assertNotCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new AppError('EMBEDDING_CANCELLED', 503, 'Embedding operation was cancelled');
  }
}

function invalidResponse(): AppError {
  return new AppError(
    'EMBEDDING_PROVIDER_INVALID_RESPONSE',
    502,
    'Embedding provider returned an invalid result',
  );
}

export class GeminiEmbeddingProvider implements EmbeddingProvider {
  private inFlight = false;

  constructor(
    private readonly config: EmbeddingEnvironment,

    private readonly client: GeminiClientPort = new GeminiEmbeddingClient(config),

    private readonly quota: EmbeddingQuota = new EmbeddingQuota(config),
  ) {}

  get profile(): Readonly<CreateEmbeddingProfileInput> {
    return createGeminiEmbeddingProfile();
  }

  async embedBatch(
    inputs: readonly EmbeddingInput[],
    signal?: AbortSignal,
  ): Promise<readonly EmbeddingResult[]> {
    assertNotCancelled(signal);

    if (inputs.length === 0) {
      return [];
    }

    if (inputs.length > this.config.GEMINI_EMBEDDING_MAX_BATCH_SIZE) {
      throw new AppError(
        'INVALID_EMBEDDING_BATCH',
        400,
        'Embedding batch exceeds the configured size',
      );
    }

    if (this.inFlight) {
      throw new AppError('EMBEDDING_PROVIDER_BUSY', 503, 'Another embedding batch is in progress');
    }

    this.inFlight = true;

    try {
      const formatted = inputs.map((input) => {
        const text = formatGeminiEmbeddingInput(input);

        if (Buffer.byteLength(text, 'utf8') > this.config.GEMINI_EMBEDDING_MAX_INPUT_BYTES) {
          throw new AppError(
            'EMBEDDING_INPUT_TOO_LARGE',
            400,
            'Embedding input exceeds the configured budget',
          );
        }

        return text;
      });

      this.quota.assertAvailable(formatted.length, 0);

      const prepared: PreparedInput[] = [];

      for (const text of formatted) {
        assertNotCancelled(signal);

        this.quota.reserve(0);

        const tokenCount = await this.client.countTokens(text, signal);

        assertNotCancelled(signal);

        if (!Number.isSafeInteger(tokenCount) || tokenCount < 1) {
          throw invalidResponse();
        }

        if (tokenCount > this.config.GEMINI_EMBEDDING_MAX_INPUT_TOKENS) {
          throw new AppError(
            'EMBEDDING_INPUT_TOO_LARGE',
            400,
            'Embedding input exceeds the configured token budget',
          );
        }

        prepared.push({
          text,
          tokenCount,
        });
      }

      const totalTokens = prepared.reduce((sum, input) => sum + input.tokenCount, 0);

      this.quota.assertAvailable(prepared.length, totalTokens);

      const results: EmbeddingResult[] = [];

      for (const input of prepared) {
        assertNotCancelled(signal);

        this.quota.reserve(input.tokenCount);

        const result = await this.client.embedText(input.text, input.tokenCount, signal);

        assertNotCancelled(signal);

        if (
          result.inputTokenCount !== input.tokenCount ||
          result.vector.length !== GEMINI_EMBEDDING_DIMENSIONS
        ) {
          throw invalidResponse();
        }

        results.push(result);
      }

      return results;
    } finally {
      this.inFlight = false;
    }
  }
}
