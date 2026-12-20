import { describe, expect, it } from 'vitest';

import type { KnowledgeDocument } from '../../src/modules/knowledge/documents/document.types.js';

import { createDocumentContentHash } from '../../src/modules/knowledge/ingestion/document-hash.js';

import { buildSearchableDocument } from '../../src/modules/knowledge/chunks/searchable-document.builder.js';

import {
  MAX_SEARCHABLE_DOCUMENT_BYTES,
  normalizeSearchableText,
} from '../../src/modules/knowledge/chunks/searchable-text.normalizer.js';

const EXTERNAL_ID = 'aaaaaaaaaaaaaaaaaaaaaaaa';

const CATEGORY_ID = 'bbbbbbbbbbbbbbbbbbbbbbbb';

const TIMESTAMP = new Date('2026-01-01T00:00:00.000Z');

function createDocument(overrides: Partial<KnowledgeDocument> = {}): KnowledgeDocument {
  const input = {
    id: '11111111-1111-4111-8111-111111111111',

    sourceId: '22222222-2222-4222-8222-222222222222',

    revision: 1,

    title: 'Cotton Shirt',

    content:
      'Product: Cotton Shirt\n' +
      'Description: Comfortable cotton fabric\n' +
      'Color: Blue\n' +
      'Material: Cotton',

    sourceUpdatedAt: TIMESTAMP,

    metadata: {
      sourceSystem: 'taans',
      entityType: 'product',
      externalId: EXTERNAL_ID,
      sourceRef: `taans:product:${EXTERNAL_ID}`,
      normalizerVersion: 1,
      categoryId: CATEGORY_ID,
    },

    isCurrent: false,

    createdAt: TIMESTAMP,

    updatedAt: TIMESTAMP,

    ...overrides,
  };

  return {
    ...input,

    contentHash: overrides.contentHash ?? createDocumentContentHash(input),
  };
}

describe('Searchable text normalization', () => {
  it('normalizes horizontal whitespace and preserves field boundaries', () => {
    expect(
      normalizeSearchableText('  Product:   Cotton Shirt\r\n' + '\tDescription:  Cotton fabric  '),
    ).toBe('Product: Cotton Shirt\n' + 'Description: Cotton fabric');
  });

  it('normalizes Unicode to NFC', () => {
    expect(normalizeSearchableText('Cafe\u0301')).toBe('Café');
  });

  it('preserves multilingual and emoji content', () => {
    expect(normalizeSearchableText('सूती कपड़ा 中文 👕')).toBe('सूती कपड़ा 中文 👕');
  });

  it('rejects empty searchable text', () => {
    expect(() => {
      normalizeSearchableText(' \n\t ');
    }).toThrow();
  });

  it('rejects unsupported control characters', () => {
    expect(() => {
      normalizeSearchableText('Product\u0000Name');
    }).toThrow();
  });

  it('rejects malformed Unicode surrogate characters', () => {
    expect(() => {
      normalizeSearchableText('Product\uD800');
    }).toThrow();
  });

  it('rejects oversized searchable documents', () => {
    const value = 'a'.repeat(MAX_SEARCHABLE_DOCUMENT_BYTES + 1);

    expect(() => {
      normalizeSearchableText(value);
    }).toThrow();
  });
});

describe('Searchable document builder', () => {
  it('builds a searchable product and preserves provenance', () => {
    const document = createDocument();

    const result = buildSearchableDocument(document);

    expect(result).toEqual({
      documentId: document.id,

      sourceId: document.sourceId,

      revision: 1,

      sourceSystem: 'taans',

      entityType: 'product',

      externalId: EXTERNAL_ID,

      sourceRef: `taans:product:${EXTERNAL_ID}`,

      categoryId: CATEGORY_ID,

      normalizerVersion: 1,

      title: document.title,

      content: document.content,

      documentContentHash: document.contentHash,
    });
  });

  it('builds category searchable documents', () => {
    const document = createDocument({
      title: 'Clothing',

      content: 'Category: Clothing\n' + 'Description: Fashion products',

      metadata: {
        sourceSystem: 'taans',
        entityType: 'category',
        externalId: EXTERNAL_ID,
        sourceRef: `taans:category:${EXTERNAL_ID}`,
        normalizerVersion: 1,
      },
    });

    const result = buildSearchableDocument(document);

    expect(result.entityType).toBe('category');
    expect(result.categoryId).toBeNull();
    expect(result.title).toBe('Clothing');
  });

  it('rejects invalid document content hashes', () => {
    const document = createDocument({
      contentHash: '0'.repeat(64),
    });

    expect(() => {
      buildSearchableDocument(document);
    }).toThrow('Document content hash verification failed');
  });

  it('rejects inconsistent source references', () => {
    const original = createDocument();

    const document = createDocument({
      metadata: {
        ...original.metadata,

        sourceRef: 'taans:product:wrong',
      },
    });

    expect(() => {
      buildSearchableDocument(document);
    }).toThrow();
  });

  it('rejects malformed category identity', () => {
    const original = createDocument();

    const document = createDocument({
      metadata: {
        ...original.metadata,

        categoryId: 'invalid-category',
      },
    });

    expect(() => {
      buildSearchableDocument(document);
    }).toThrow();
  });

  it('rejects unsupported normalizer versions', () => {
    const original = createDocument();

    const document = createDocument({
      metadata: {
        ...original.metadata,

        normalizerVersion: 999,
      },
    });

    expect(() => {
      buildSearchableDocument(document);
    }).toThrow();
  });

  it('rejects inconsistent document titles', () => {
    const document = createDocument({
      title: 'Different Product',
    });

    expect(() => {
      buildSearchableDocument(document);
    }).toThrow();
  });

  it('produces deterministic searchable documents', () => {
    const document = createDocument();

    expect(buildSearchableDocument(document)).toEqual(buildSearchableDocument(document));
  });
});
