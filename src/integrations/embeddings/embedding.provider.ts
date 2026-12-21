import type { CreateEmbeddingProfileInput } from '../../modules/knowledge/embeddings/embedding.types.js';

export interface DocumentEmbeddingInput {
  kind: 'document';
  title: string | null;
  content: string;
}

export interface QueryEmbeddingInput {
  kind: 'query';
  content: string;
}

export type EmbeddingInput = DocumentEmbeddingInput | QueryEmbeddingInput;

export interface EmbeddingResult {
  readonly vector: readonly number[];
  readonly inputTokenCount: number;
}

export interface EmbeddingProvider {
  readonly profile: Readonly<CreateEmbeddingProfileInput>;

  /**
   * Return exactly one embedding per input,
   * preserving the original input order.
   *
   * Reject invalid dimensions, malformed vectors,
   * incomplete responses and over-budget inputs.
   */
  embedBatch(
    inputs: readonly EmbeddingInput[],
    signal?: AbortSignal,
  ): Promise<readonly EmbeddingResult[]>;
}
