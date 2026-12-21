import { describe, expect, it } from 'vitest';

import { parseRagAnswer } from '../../src/modules/knowledge/rag/rag-answer.contract.js';

const VALID_ANSWER = {
  status: 'answered',
  answer: 'The cotton shirt is suitable for summer.',
  citationIds: ['E1'],
};

describe('RAG answer contract', () => {
  it('accepts a valid grounded answer', () => {
    expect(parseRagAnswer(JSON.stringify(VALID_ANSWER))).toEqual(VALID_ANSWER);
  });

  it('accepts an insufficient-evidence answer', () => {
    const answer = {
      status: 'insufficient_evidence',
      answer: 'There is not enough catalogue evidence.',
      citationIds: [],
    };

    expect(parseRagAnswer(JSON.stringify(answer))).toEqual(answer);
  });

  it('trims the generated answer', () => {
    expect(
      parseRagAnswer(
        JSON.stringify({
          ...VALID_ANSWER,
          answer: '  Suitable for summer.  ',
        }),
      ).answer,
    ).toBe('Suitable for summer.');
  });

  it('rejects malformed JSON', () => {
    expect(() => parseRagAnswer('{invalid-json')).toThrow(
      'Language model returned an invalid answer',
    );
  });

  it('rejects markdown-wrapped JSON', () => {
    const text = '```json\n' + JSON.stringify(VALID_ANSWER) + '\n```';

    expect(() => parseRagAnswer(text)).toThrow('Language model returned an invalid answer');
  });

  it.each([
    {
      name: 'missing status',
      value: {
        answer: VALID_ANSWER.answer,
        citationIds: ['E1'],
      },
    },
    {
      name: 'unknown status',
      value: {
        ...VALID_ANSWER,
        status: 'success',
      },
    },
    {
      name: 'blank answer',
      value: {
        ...VALID_ANSWER,
        answer: '   ',
      },
    },
    {
      name: 'oversized answer',
      value: {
        ...VALID_ANSWER,
        answer: 'a'.repeat(3001),
      },
    },
    {
      name: 'non-string answer',
      value: {
        ...VALID_ANSWER,
        answer: 123,
      },
    },
    {
      name: 'answered result without citations',
      value: {
        ...VALID_ANSWER,
        citationIds: [],
      },
    },
    {
      name: 'insufficient evidence with citations',
      value: {
        ...VALID_ANSWER,
        status: 'insufficient_evidence',
      },
    },
    {
      name: 'invalid citation identifier',
      value: {
        ...VALID_ANSWER,
        citationIds: ['E6'],
      },
    },
    {
      name: 'duplicate citations',
      value: {
        ...VALID_ANSWER,
        citationIds: ['E1', 'E1'],
      },
    },
    {
      name: 'too many citations',
      value: {
        ...VALID_ANSWER,
        citationIds: ['E1', 'E2', 'E3', 'E4', 'E5', 'E1'],
      },
    },
    {
      name: 'unexpected response field',
      value: {
        ...VALID_ANSWER,
        confidence: 0.99,
      },
    },
    {
      name: 'non-array citations',
      value: {
        ...VALID_ANSWER,
        citationIds: 'E1',
      },
    },
  ])('rejects $name', ({ value }) => {
    expect(() => parseRagAnswer(JSON.stringify(value))).toThrow(
      'Language model returned an invalid answer',
    );
  });
});
