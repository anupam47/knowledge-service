import { describe, expect, it } from 'vitest';

import type { KnowledgeDocument } from '../../src/modules/knowledge/documents/document.types.js';

import type { KnowledgeSource } from '../../src/modules/knowledge/sources/source.types.js';

import { createDocumentContentHash } from '../../src/modules/knowledge/ingestion/document-hash.js';

import {
  buildDocumentChunks,
  createChunkContentHash,
} from '../../src/modules/knowledge/chunks/document-chunk.builder.js';

const TIMESTAMP = new Date('2026-01-01T00:00:00.000Z');

const SOURCE_ID = '11111111-1111-4111-8111-111111111111';

const DOCUMENT_ID = '22222222-2222-4222-8222-222222222222';

const EXTERNAL_ID = 'aaaaaaaaaaaaaaaaaaaaaaaa';

function createFixture(
  content = 'Product: Cotton Shirt\n' +
    'Description: Comfortable cotton fabric\n' +
    'Color: Blue\n' +
    'Material: Cotton',
) {
  const source: KnowledgeSource = {
    id: SOURCE_ID,

    sourceSystem: 'taans',

    entityType: 'product',

    externalId: EXTERNAL_ID,

    status: 'active',

    sourceUpdatedAt: TIMESTAMP,

    lastSyncedAt: TIMESTAMP,

    createdAt: TIMESTAMP,

    updatedAt: TIMESTAMP,
  };

  const input = {
    id: DOCUMENT_ID,

    sourceId: SOURCE_ID,

    revision: 1,

    title: 'Cotton Shirt',

    content,

    sourceUpdatedAt: TIMESTAMP,

    metadata: {
      sourceSystem: 'taans',

      entityType: 'product',

      externalId: EXTERNAL_ID,

      sourceRef: `taans:product:${EXTERNAL_ID}`,

      normalizerVersion: 1,

      categoryId: null,
    },

    isCurrent: false,

    createdAt: TIMESTAMP,

    updatedAt: TIMESTAMP,
  };

  const document: KnowledgeDocument = {
    ...input,

    contentHash: createDocumentContentHash(input),
  };

  return {
    source,

    document,
  };
}

describe('Chunk content hashing', () => {
  it('uses deterministic SHA-256 content hashes', () => {
    expect(createChunkContentHash('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223' + 'b00361a396177a9cb410ff61f20015ad',
    );
  });
});

describe('Document chunk builder', () => {
  it('generates deterministic chunk records', () => {
    const { document, source } = createFixture();

    expect(buildDocumentChunks(document, source)).toEqual(buildDocumentChunks(document, source));
  });

  it('assigns ordinals, content hashes and byte bounds', () => {
    const { document, source } = createFixture();

    const chunks = buildDocumentChunks(document, source, {
      chunking: {
        maxChunkBytes: 32,

        strategy: 'fixed',
      },
    });

    expect(chunks.length).toBeGreaterThan(1);

    for (const [index, chunk] of chunks.entries()) {
      expect(chunk.chunkIndex).toBe(index);

      expect(chunk.contentHash).toBe(createChunkContentHash(chunk.content));

      expect(Buffer.byteLength(chunk.content, 'utf8')).toBeLessThanOrEqual(32);

      expect(chunk.tokenCount).toBeNull();
    }
  });

  it('preserves source revision, scope and evidence offsets', () => {
    const { document, source } = createFixture();

    const chunks = buildDocumentChunks(document, source);

    expect(chunks).toHaveLength(1);

    expect(chunks[0]?.metadata).toMatchObject({
      metadataVersion: 1,

      sourceId: SOURCE_ID,

      sourceSystem: 'taans',

      entityType: 'product',

      externalId: EXTERNAL_ID,

      sourceRef: `taans:product:${EXTERNAL_ID}`,

      accessScope: 'authenticated_catalog',

      documentId: DOCUMENT_ID,

      documentRevision: 1,

      documentContentHash: document.contentHash,

      startOffset: 0,

      endOffset: document.content.length,

      offsetUnit: 'utf16_code_units',

      sourceUpdatedAt: TIMESTAMP.toISOString(),

      tokenCounterId: null,
    });
  });

  it('keeps repeated text hashes equal but evidence references distinct', () => {
    const { document, source } = createFixture(
      'Product: Cotton Shirt\n' + 'Description: ' + 'a'.repeat(180),
    );

    const chunks = buildDocumentChunks(document, source, {
      chunking: {
        strategy: 'fixed',

        maxChunkBytes: 32,
      },
    });

    const repeated = chunks.filter((chunk) => chunk.content === 'a'.repeat(32));

    expect(repeated.length).toBeGreaterThan(1);

    expect(new Set(repeated.map((chunk) => chunk.contentHash)).size).toBe(1);

    expect(new Set(repeated.map((chunk) => chunk.metadata.citationRef)).size).toBe(repeated.length);
  });

  it('supports an injected token counter', () => {
    const { document, source } = createFixture();

    const chunks = buildDocumentChunks(document, source, {
      tokenBudget: {
        maxTokens: 100,

        counter: {
          id: 'test-counter-v1',

          count: (content) => content.split(/\s+/u).length,
        },
      },
    });

    expect(chunks[0]?.tokenCount).toBe(document.content.split(/\s+/u).length);

    expect(chunks[0]?.metadata.tokenCounterId).toBe('test-counter-v1');

    expect(chunks[0]?.metadata.maxTokensPerChunk).toBe(100);
  });

  it('rejects invalid token budgets', () => {
    const { document, source } = createFixture();

    expect(() => {
      buildDocumentChunks(document, source, {
        tokenBudget: {
          maxTokens: 0,

          counter: {
            id: 'test-counter',

            count: () => 1,
          },
        },
      });
    }).toThrow('Invalid chunk token budget configuration');
  });

  it('rejects invalid token counter identifiers', () => {
    const { document, source } = createFixture();

    expect(() => {
      buildDocumentChunks(document, source, {
        tokenBudget: {
          maxTokens: 100,

          counter: {
            id: 'invalid counter id',

            count: () => 1,
          },
        },
      });
    }).toThrow('Invalid chunk token budget configuration');
  });

  it('rejects invalid token counter output', () => {
    const { document, source } = createFixture();

    expect(() => {
      buildDocumentChunks(document, source, {
        tokenBudget: {
          maxTokens: 100,

          counter: {
            id: 'test-counter',

            count: () => 0,
          },
        },
      });
    }).toThrow('Chunk token count is invalid');
  });

  it('rejects chunks that exceed the actual token budget', () => {
    const { document, source } = createFixture();

    expect(() => {
      buildDocumentChunks(document, source, {
        tokenBudget: {
          maxTokens: 10,

          counter: {
            id: 'test-counter',

            count: () => 11,
          },
        },
      });
    }).toThrow('Chunk exceeds the configured token budget');
  });

  it('rejects documents linked to a different source', () => {
    const { document, source } = createFixture();

    expect(() => {
      buildDocumentChunks(document, {
        ...source,

        id: DOCUMENT_ID,
      });
    }).toThrow('Document source is invalid or unavailable');
  });

  it('rejects inconsistent external source identity', () => {
    const { document, source } = createFixture();

    expect(() => {
      buildDocumentChunks(document, {
        ...source,

        externalId: 'bbbbbbbbbbbbbbbbbbbbbbbb',
      });
    }).toThrow('Document source is invalid or unavailable');
  });

  it.each(['inactive', 'deleted'] as const)('rejects %s sources', (status) => {
    const { document, source } = createFixture();

    expect(() => {
      buildDocumentChunks(document, {
        ...source,

        status,
      });
    }).toThrow('Document source is invalid or unavailable');
  });

  it('preserves document revision provenance when source freshness increases', () => {
    const { document, source } = createFixture();

    const original = buildDocumentChunks(document, source);

    const refreshed = buildDocumentChunks(document, {
      ...source,

      sourceUpdatedAt: new Date('2026-01-02T00:00:00.000Z'),
    });

    expect(refreshed).toEqual(original);
  });

  it('rejects invalid document source timestamps', () => {
    const { document, source } = createFixture();

    expect(() => {
      buildDocumentChunks(
        {
          ...document,

          sourceUpdatedAt: new Date(NaN),
        },
        source,
      );
    }).toThrow('Document source is invalid or unavailable');
  });
});
