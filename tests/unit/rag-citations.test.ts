import assert from 'node:assert/strict';

import { describe, expect, it } from 'vitest';

import type { VectorSearchResult } from '../../src/modules/knowledge/retrieval/vector-search.types.js';

import { buildGroundedPrompt } from '../../src/modules/knowledge/rag/grounded-prompt.builder.js';

import { parseRagAnswer } from '../../src/modules/knowledge/rag/rag-answer.contract.js';

import { resolveRagCitations } from '../../src/modules/knowledge/rag/rag-citations.js';

const FIRST: VectorSearchResult = {
  chunkId: '20000000-0000-4000-8000-000000000001',
  documentId: '10000000-0000-4000-8000-000000000001',
  sourceId: '40000000-0000-4000-8000-000000000001',
  sourceSystem: 'taans',
  entityType: 'product',
  externalId: 'a'.repeat(24),
  title: 'Cotton Shirt',
  chunkIndex: 0,
  content: 'Lightweight and breathable cotton clothing.',
  cosineDistance: 0.2,
  cosineSimilarity: 0.8,
};

const SECOND: VectorSearchResult = {
  ...FIRST,
  chunkId: '20000000-0000-4000-8000-000000000002',
  chunkIndex: 1,
  content: 'Suitable for warm weather.',
  cosineDistance: 0.3,
  cosineSimilarity: 0.7,
};

function createEvidence() {
  const prompt = buildGroundedPrompt('Is cotton suitable for summer?', [FIRST, SECOND]);

  assert.ok(prompt);

  return prompt.evidence;
}

function createAnswer(citationIds: string[]) {
  return parseRagAnswer(
    JSON.stringify({
      status: 'answered',
      answer: 'Cotton is suitable for summer.',
      citationIds,
    }),
  );
}

describe('RAG citation validation', () => {
  it('resolves citations using trusted evidence metadata', () => {
    const result = resolveRagCitations(createAnswer(['E1']), createEvidence());

    expect(result).toEqual({
      status: 'answered',
      answer: 'Cotton is suitable for summer.',
      citations: [
        {
          citationId: 'E1',
          sourceRef: `taans:product:${FIRST.externalId}`,
          sourceSystem: FIRST.sourceSystem,
          entityType: FIRST.entityType,
          externalId: FIRST.externalId,
          title: FIRST.title,
          chunkId: FIRST.chunkId,
          documentId: FIRST.documentId,
          chunkIndex: FIRST.chunkIndex,
        },
      ],
    });
  });

  it('preserves the citation order from the validated answer', () => {
    const result = resolveRagCitations(createAnswer(['E2', 'E1']), createEvidence());

    expect(result.citations.map((citation) => citation.chunkId)).toEqual([
      SECOND.chunkId,
      FIRST.chunkId,
    ]);
  });

  it('rejects an identifier absent from the provided evidence', () => {
    expect(() => resolveRagCitations(createAnswer(['E3']), createEvidence())).toThrow(
      'Language model cited evidence that was not provided',
    );
  });

  it('rejects an entire response containing an invalid citation', () => {
    expect(() => resolveRagCitations(createAnswer(['E1', 'E3']), createEvidence())).toThrow(
      'Language model cited evidence that was not provided',
    );
  });

  it('rejects a citation when no evidence was provided', () => {
    expect(() => resolveRagCitations(createAnswer(['E1']), [])).toThrow(
      'Language model cited evidence that was not provided',
    );
  });

  it('returns insufficient evidence without citations', () => {
    const answer = parseRagAnswer(
      JSON.stringify({
        status: 'insufficient_evidence',
        answer: 'The catalogue does not contain enough information.',
        citationIds: [],
      }),
    );

    expect(resolveRagCitations(answer, createEvidence())).toEqual({
      status: answer.status,
      answer: answer.answer,
      citations: [],
    });
  });

  it('rejects citations to chunks excluded by the context builder', () => {
    const prompt = buildGroundedPrompt('cotton', [
      FIRST,
      {
        ...SECOND,
        cosineDistance: 0.7,
        cosineSimilarity: 0.3,
      },
    ]);

    assert.ok(prompt);

    expect(prompt.evidence).toHaveLength(1);

    expect(() => resolveRagCitations(createAnswer(['E2']), prompt.evidence)).toThrow(
      'Language model cited evidence that was not provided',
    );
  });
});
