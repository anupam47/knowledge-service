import { describe, expect, it } from 'vitest';

import { createDocumentContentHash } from '../../src/modules/knowledge/ingestion/document-hash.js';

describe('Knowledge document content hash', () => {
  const input = {
    title: 'Cotton T-shirt',
    content: 'Product: Cotton T-shirt',
    metadata: {
      sourceSystem: 'taans',
      normalizerVersion: 1,
    },
  };

  it('generates a lowercase SHA-256 hash', () => {
    expect(createDocumentContentHash(input)).toMatch(/^[0-9a-f]{64}$/u);
  });

  it('generates the same hash for identical content', () => {
    expect(createDocumentContentHash(input)).toBe(createDocumentContentHash(input));
  });

  it('detects a changed title', () => {
    expect(
      createDocumentContentHash({
        ...input,
        title: 'Linen T-shirt',
      }),
    ).not.toBe(createDocumentContentHash(input));
  });

  it('detects changed document content', () => {
    expect(
      createDocumentContentHash({
        ...input,
        content: 'Product: Linen T-shirt',
      }),
    ).not.toBe(createDocumentContentHash(input));
  });

  it('detects changed metadata', () => {
    expect(
      createDocumentContentHash({
        ...input,
        metadata: {
          ...input.metadata,
          normalizerVersion: 2,
        },
      }),
    ).not.toBe(createDocumentContentHash(input));
  });

  it('ignores JSON object property ordering', () => {
    expect(
      createDocumentContentHash({
        ...input,
        metadata: {
          normalizerVersion: 1,
          sourceSystem: 'taans',
        },
      }),
    ).toBe(createDocumentContentHash(input));
  });

  it('canonicalizes nested JSON objects', () => {
    const first = createDocumentContentHash({
      ...input,
      metadata: {
        nested: {
          color: 'Blue',
          size: 'M',
        },
      },
    });

    const second = createDocumentContentHash({
      ...input,
      metadata: {
        nested: {
          size: 'M',
          color: 'Blue',
        },
      },
    });

    expect(first).toBe(second);
  });

  it('preserves meaningful array ordering', () => {
    const first = createDocumentContentHash({
      ...input,
      metadata: {
        values: ['Blue', 'Red'],
      },
    });

    const second = createDocumentContentHash({
      ...input,
      metadata: {
        values: ['Red', 'Blue'],
      },
    });

    expect(first).not.toBe(second);
  });
});
