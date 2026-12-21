import type { CreateEmbeddingProfileInput } from '../../modules/knowledge/embeddings/embedding.types.js';

import { AppError } from '../../shared/errors/app-error.js';

import type { EmbeddingInput } from './embedding.provider.js';

export const GEMINI_EMBEDDING_MODEL = 'gemini-embedding-2';

export const GEMINI_EMBEDDING_DIMENSIONS = 768;

export const GEMINI_EMBEDDING_CONFIGURATION_VERSION = 1;

export const GEMINI_EMBEDDING_MODEL_TOKEN_LIMIT = 8192;

export function createGeminiEmbeddingProfile(): CreateEmbeddingProfileInput {
  return {
    provider: 'gemini',
    model: GEMINI_EMBEDDING_MODEL,
    dimensions: GEMINI_EMBEDDING_DIMENSIONS,
    configurationVersion: GEMINI_EMBEDDING_CONFIGURATION_VERSION,
    configuration: {
      apiVersion: 'v1beta',
      modality: 'text',
      inputFormatVersion: 1,
      documentFormat: 'title: {title} | text: {content}',
      queryFormat: 'task: search result | query: {content}',
      outputNormalization: 'provider-l2',
      similarityMetric: 'cosine',
    },
  };
}

export function formatGeminiEmbeddingInput(input: EmbeddingInput): string {
  if (input.content.trim().length === 0) {
    throw new AppError('INVALID_EMBEDDING_INPUT', 400, 'Embedding content must not be empty');
  }

  if (input.kind === 'query') {
    return `task: search result | query: ${input.content}`;
  }

  if (input.title !== null && input.title.trim().length === 0) {
    throw new AppError(
      'INVALID_EMBEDDING_INPUT',
      400,
      'Embedding document title must not be empty',
    );
  }

  return `title: ${input.title ?? 'none'} | text: ${input.content}`;
}
