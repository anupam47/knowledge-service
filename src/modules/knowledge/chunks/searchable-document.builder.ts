import { AppError } from '../../../shared/errors/app-error.js';

import type { KnowledgeDocument } from '../documents/document.types.js';

import { createDocumentContentHash } from '../ingestion/document-hash.js';

import { normalizeSearchableText } from './searchable-text.normalizer.js';

import type { SearchableDocument } from './searchable-document.types.js';

const EXTERNAL_ID_PATTERN = /^[0-9a-f]{24}$/u;

function invalidDocument(): AppError {
  return new AppError(
    'SEARCHABLE_DOCUMENT_INVALID',
    422,
    'Document cannot be prepared for chunking',
  );
}

export function buildSearchableDocument(document: KnowledgeDocument): SearchableDocument {
  const { metadata } = document;

  const { sourceSystem, entityType, externalId, sourceRef, normalizerVersion } = metadata;

  if (
    sourceSystem !== 'taans' ||
    (entityType !== 'product' && entityType !== 'category') ||
    typeof externalId !== 'string' ||
    !EXTERNAL_ID_PATTERN.test(externalId) ||
    typeof sourceRef !== 'string' ||
    normalizerVersion !== 1
  ) {
    throw invalidDocument();
  }

  if (!Number.isSafeInteger(document.revision) || document.revision < 1) {
    throw invalidDocument();
  }

  const expectedSourceRef = [sourceSystem, entityType, externalId].join(':');

  if (sourceRef !== expectedSourceRef) {
    throw invalidDocument();
  }

  let categoryId: string | null = null;

  if (entityType === 'product') {
    const value = metadata.categoryId;

    if (value !== null) {
      if (typeof value !== 'string' || !EXTERNAL_ID_PATTERN.test(value)) {
        throw invalidDocument();
      }

      categoryId = value;
    }
  }

  const title = normalizeSearchableText(document.title);

  const content = normalizeSearchableText(document.content);

  if (title.includes('\n')) {
    throw invalidDocument();
  }

  const label = entityType === 'product' ? 'Product' : 'Category';

  const firstLine = content.split('\n')[0];

  if (firstLine !== `${label}: ${title}`) {
    throw invalidDocument();
  }

  // Verify the original persisted document.
  // Normalization for chunking must not silently
  // change the original document identity.
  const actualContentHash = createDocumentContentHash({
    title: document.title,
    content: document.content,
    metadata: document.metadata,
  });

  if (actualContentHash !== document.contentHash) {
    throw new AppError(
      'DOCUMENT_INTEGRITY_FAILED',
      422,
      'Document content hash verification failed',
    );
  }

  return {
    documentId: document.id,

    sourceId: document.sourceId,

    revision: document.revision,

    sourceSystem,

    entityType,

    externalId,

    sourceRef,

    categoryId,

    normalizerVersion,

    title,

    content,

    documentContentHash: document.contentHash,
  };
}
