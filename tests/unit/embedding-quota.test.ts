import { describe, expect, it } from 'vitest';

import { EmbeddingQuota } from '../../src/integrations/embeddings/embedding-quota.js';

const config = {
  GEMINI_EMBEDDING_REQUESTS_PER_MINUTE: 3,
  GEMINI_EMBEDDING_TOKENS_PER_MINUTE: 100,
  GEMINI_EMBEDDING_REQUESTS_PER_DAY: 5,
};

describe('Embedding quota controller', () => {
  it('starts with zero usage', () => {
    const quota = new EmbeddingQuota(config);

    expect(quota.getUsage()).toEqual({
      requestsLastMinute: 0,
      tokensLastMinute: 0,
      requestsLastDay: 0,
    });
  });

  it('counts requests without embedding tokens', () => {
    const quota = new EmbeddingQuota(config);

    quota.reserve(0);

    expect(quota.getUsage()).toEqual({
      requestsLastMinute: 1,
      tokensLastMinute: 0,
      requestsLastDay: 1,
    });
  });

  it('counts embedding requests and tokens', () => {
    const quota = new EmbeddingQuota(config);

    quota.reserve(20);
    quota.reserve(30);

    expect(quota.getUsage()).toEqual({
      requestsLastMinute: 2,
      tokensLastMinute: 50,
      requestsLastDay: 2,
    });
  });

  it('allows the exact request limit', () => {
    const quota = new EmbeddingQuota(config);

    quota.reserve(0);
    quota.reserve(0);
    quota.reserve(0);

    expect(quota.getUsage().requestsLastMinute).toBe(3);
  });

  it('rejects requests beyond the minute limit', () => {
    const quota = new EmbeddingQuota(config);

    quota.reserve(0);
    quota.reserve(0);
    quota.reserve(0);

    expect(() => {
      quota.reserve(0);
    }).toThrow('Application embedding quota exceeded');

    expect(quota.getUsage().requestsLastMinute).toBe(3);
  });

  it('allows the exact token limit', () => {
    const quota = new EmbeddingQuota(config);

    quota.reserve(100);

    expect(quota.getUsage().tokensLastMinute).toBe(100);
  });

  it('rejects requests beyond the token limit', () => {
    const quota = new EmbeddingQuota(config);

    quota.reserve(90);

    expect(() => {
      quota.reserve(11);
    }).toThrow('Application embedding quota exceeded');

    expect(quota.getUsage()).toEqual({
      requestsLastMinute: 1,
      tokensLastMinute: 90,
      requestsLastDay: 1,
    });
  });

  it('expires minute usage at the window boundary', () => {
    let now = 0;

    const quota = new EmbeddingQuota(config, () => now);

    quota.reserve(100);

    now = 59_999;

    expect(quota.getUsage().tokensLastMinute).toBe(100);

    now = 60_000;

    expect(quota.getUsage()).toEqual({
      requestsLastMinute: 0,
      tokensLastMinute: 0,
      requestsLastDay: 1,
    });
  });

  it('enforces the rolling daily request budget', () => {
    let now = 0;

    const quota = new EmbeddingQuota(config, () => now);

    quota.reserve(0);
    quota.reserve(0);
    quota.reserve(0);

    now += 60_000;

    quota.reserve(0);
    quota.reserve(0);

    now += 60_000;

    expect(() => {
      quota.reserve(0);
    }).toThrow('Application embedding quota exceeded');

    expect(quota.getUsage().requestsLastDay).toBe(5);
  });

  it('expires daily usage after 24 hours', () => {
    let now = 0;

    const quota = new EmbeddingQuota(config, () => now);

    quota.reserve(25);

    now = 86_400_000;

    expect(quota.getUsage()).toEqual({
      requestsLastMinute: 0,
      tokensLastMinute: 0,
      requestsLastDay: 0,
    });
  });

  it('checks batch capacity without consuming quota', () => {
    const quota = new EmbeddingQuota(config);

    quota.assertAvailable(3, 100);

    expect(quota.getUsage()).toEqual({
      requestsLastMinute: 0,
      tokensLastMinute: 0,
      requestsLastDay: 0,
    });
  });

  it('rejects a batch exceeding available capacity', () => {
    const quota = new EmbeddingQuota(config);

    quota.reserve(50);

    expect(() => {
      quota.assertAvailable(2, 51);
    }).toThrow('Application embedding quota exceeded');

    expect(quota.getUsage().requestsLastMinute).toBe(1);
  });

  it.each([
    { requests: 0, tokens: 0 },
    { requests: -1, tokens: 0 },
    { requests: 1.5, tokens: 0 },
    { requests: 1, tokens: -1 },
    { requests: 1, tokens: 1.5 },
    { requests: 1, tokens: Infinity },
    { requests: NaN, tokens: 0 },
  ])('rejects invalid quota reservations', ({ requests, tokens }) => {
    const quota = new EmbeddingQuota(config);

    expect(() => {
      quota.assertAvailable(requests, tokens);
    }).toThrow('Invalid embedding quota reservation');
  });
});
