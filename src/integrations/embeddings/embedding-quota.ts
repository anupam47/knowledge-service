import type { EmbeddingEnvironment } from '../../config/embedding-env.js';

import { AppError } from '../../shared/errors/app-error.js';

const MINUTE_MS = 60_000;

const DAY_MS = 24 * 60 * MINUTE_MS;

type QuotaConfiguration = Pick<
  EmbeddingEnvironment,
  | 'GEMINI_EMBEDDING_REQUESTS_PER_MINUTE'
  | 'GEMINI_EMBEDDING_TOKENS_PER_MINUTE'
  | 'GEMINI_EMBEDDING_REQUESTS_PER_DAY'
>;

interface QuotaEntry {
  startedAt: number;
  tokens: number;
}

export interface EmbeddingQuotaUsage {
  requestsLastMinute: number;
  tokensLastMinute: number;
  requestsLastDay: number;
}

function quotaExceeded(): AppError {
  return new AppError(
    'EMBEDDING_LOCAL_QUOTA_EXCEEDED',
    503,
    'Application embedding quota exceeded',
  );
}

export class EmbeddingQuota {
  private entries: QuotaEntry[] = [];

  constructor(
    private readonly config: QuotaConfiguration,
    private readonly now: () => number = () => performance.now(),
  ) {}

  private usageAt(currentTime: number): EmbeddingQuotaUsage {
    this.entries = this.entries.filter((entry) => currentTime - entry.startedAt < DAY_MS);

    const recent = this.entries.filter((entry) => currentTime - entry.startedAt < MINUTE_MS);

    return {
      requestsLastMinute: recent.length,

      tokensLastMinute: recent.reduce((total, entry) => total + entry.tokens, 0),

      requestsLastDay: this.entries.length,
    };
  }

  getUsage(): EmbeddingQuotaUsage {
    return this.usageAt(this.now());
  }

  assertAvailable(requestCount: number, inputTokens: number): void {
    if (
      !Number.isSafeInteger(requestCount) ||
      requestCount < 1 ||
      !Number.isSafeInteger(inputTokens) ||
      inputTokens < 0
    ) {
      throw new RangeError('Invalid embedding quota reservation');
    }

    const usage = this.getUsage();

    if (
      usage.requestsLastMinute + requestCount > this.config.GEMINI_EMBEDDING_REQUESTS_PER_MINUTE ||
      usage.tokensLastMinute + inputTokens > this.config.GEMINI_EMBEDDING_TOKENS_PER_MINUTE ||
      usage.requestsLastDay + requestCount > this.config.GEMINI_EMBEDDING_REQUESTS_PER_DAY
    ) {
      throw quotaExceeded();
    }
  }

  reserve(inputTokens: number): void {
    this.assertAvailable(1, inputTokens);

    this.entries.push({
      startedAt: this.now(),
      tokens: inputTokens,
    });
  }
}
