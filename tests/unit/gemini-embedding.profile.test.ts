import { describe, expect, it } from 'vitest';

import {
  createGeminiEmbeddingProfile,
  formatGeminiEmbeddingInput,
  GEMINI_EMBEDDING_CONFIGURATION_VERSION,
  GEMINI_EMBEDDING_DIMENSIONS,
  GEMINI_EMBEDDING_MODEL,
  GEMINI_EMBEDDING_MODEL_TOKEN_LIMIT,
} from '../../src/integrations/embeddings/gemini-embedding.profile.js';

describe('Gemini embedding profile', () => {
  it('uses the selected stable embedding model', () => {
    expect(GEMINI_EMBEDDING_MODEL).toBe('gemini-embedding-2');
  });

  it('uses database-compatible dimensions', () => {
    expect(GEMINI_EMBEDDING_DIMENSIONS).toBe(768);
    expect(GEMINI_EMBEDDING_DIMENSIONS).toBeLessThanOrEqual(2000);
  });

  it('defines the documented model token limit', () => {
    expect(GEMINI_EMBEDDING_MODEL_TOKEN_LIMIT).toBe(8192);
  });

  it('uses configuration version one', () => {
    expect(GEMINI_EMBEDDING_CONFIGURATION_VERSION).toBe(1);
  });

  it('creates the expected embedding profile', () => {
    expect(createGeminiEmbeddingProfile()).toEqual({
      provider: 'gemini',
      model: 'gemini-embedding-2',
      dimensions: 768,
      configurationVersion: 1,
      configuration: {
        apiVersion: 'v1beta',
        modality: 'text',
        inputFormatVersion: 1,
        documentFormat: 'title: {title} | text: {content}',
        queryFormat: 'task: search result | query: {content}',
        outputNormalization: 'provider-l2',
        similarityMetric: 'cosine',
      },
    });
  });

  it('creates independent profile configurations', () => {
    const first = createGeminiEmbeddingProfile();
    const second = createGeminiEmbeddingProfile();

    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    expect(first.configuration).not.toBe(second.configuration);
  });
});

describe('Gemini embedding input formatting', () => {
  it('formats a document with its title', () => {
    expect(
      formatGeminiEmbeddingInput({
        kind: 'document',
        title: 'Cotton T-shirt',
        content: 'Breathable cotton fabric',
      }),
    ).toBe('title: Cotton T-shirt | text: Breathable cotton fabric');
  });

  it('formats a document without a title', () => {
    expect(
      formatGeminiEmbeddingInput({
        kind: 'document',
        title: null,
        content: 'Cotton fabric',
      }),
    ).toBe('title: none | text: Cotton fabric');
  });

  it('formats a retrieval query', () => {
    expect(
      formatGeminiEmbeddingInput({
        kind: 'query',
        content: 'Comfortable summer clothes',
      }),
    ).toBe('task: search result | query: Comfortable summer clothes');
  });

  it('preserves Unicode and original document content', () => {
    const content = 'सूती कपड़े\nCotton 👕';

    expect(
      formatGeminiEmbeddingInput({
        kind: 'document',
        title: 'Clothing',
        content,
      }),
    ).toBe(`title: Clothing | text: ${content}`);
  });

  it('preserves original query content', () => {
    expect(
      formatGeminiEmbeddingInput({
        kind: 'query',
        content: '  Cotton clothes  ',
      }),
    ).toBe('task: search result | query:   Cotton clothes  ');
  });

  it.each(['', ' ', '\n', '\t'])('rejects empty document content', (content) => {
    expect(() =>
      formatGeminiEmbeddingInput({
        kind: 'document',
        title: 'Clothing',
        content,
      }),
    ).toThrow('Embedding content must not be empty');
  });

  it.each(['', ' ', '\n', '\t'])('rejects empty query content', (content) => {
    expect(() =>
      formatGeminiEmbeddingInput({
        kind: 'query',
        content,
      }),
    ).toThrow('Embedding content must not be empty');
  });

  it.each(['', ' ', '\n', '\t'])('rejects blank document titles', (title) => {
    expect(() =>
      formatGeminiEmbeddingInput({
        kind: 'document',
        title,
        content: 'Cotton fabric',
      }),
    ).toThrow('Embedding document title must not be empty');
  });
});
