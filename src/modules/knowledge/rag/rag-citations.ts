import { AppError } from '../../../shared/errors/app-error.js';

import type { VectorSearchResult } from '../retrieval/vector-search.types.js';

import type { RagEvidence } from './grounded-prompt.builder.js';

import type { RagAnswer } from './rag-answer.contract.js';

export interface RagCitation extends Pick<
  VectorSearchResult,
  'chunkId' | 'documentId' | 'sourceSystem' | 'entityType' | 'externalId' | 'title' | 'chunkIndex'
> {
  citationId: string;
  sourceRef: string;
}

export interface GroundedRagAnswer {
  status: RagAnswer['status'];
  answer: string;
  citations: RagCitation[];
}

export function resolveRagCitations(
  answer: RagAnswer,
  evidence: readonly RagEvidence[],
): GroundedRagAnswer {
  const citations = answer.citationIds.map((citationId) => {
    const match = evidence.find((item) => item.citationId === citationId);

    if (!match) {
      throw new AppError(
        'RAG_INVALID_CITATION',
        502,
        'Language model cited evidence that was not provided',
      );
    }

    const chunk = match.chunk;

    return {
      citationId,
      sourceRef: `${chunk.sourceSystem}:${chunk.entityType}:${chunk.externalId}`,
      sourceSystem: chunk.sourceSystem,
      entityType: chunk.entityType,
      externalId: chunk.externalId,
      title: chunk.title,
      documentId: chunk.documentId,
      chunkId: chunk.chunkId,
      chunkIndex: chunk.chunkIndex,
    };
  });

  return {
    status: answer.status,
    answer: answer.answer,
    citations,
  };
}
