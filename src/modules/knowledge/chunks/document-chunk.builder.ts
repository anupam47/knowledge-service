import { createHash } from 'node:crypto';

import { AppError } from '../../../shared/errors/app-error.js';

import type { KnowledgeDocument } from '../documents/document.types.js';

import type { KnowledgeSource } from '../sources/source.types.js';

import type { CreateDocumentChunkInput } from './chunk.types.js';

import type { ChunkingOptions } from './chunking-policy.js';

import { buildSearchableDocument } from './searchable-document.builder.js';

import { chunkSearchableText } from './text-chunker.js';

export interface ChunkTokenCounter {
  readonly id: string;

  count(content: string): number;
}

export interface ChunkTokenBudget {
  counter: ChunkTokenCounter;

  maxTokens: number;
}

export interface BuildDocumentChunksOptions {
  chunking?: ChunkingOptions;

  tokenBudget?: ChunkTokenBudget;
}

const METADATA_VERSION = 1;

const ACCESS_SCOPE = 'authenticated_catalog';

function invalidSource(): AppError {
  return new AppError('CHUNK_SOURCE_INVALID', 422, 'Document source is invalid or unavailable');
}

export function createChunkContentHash(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

function validateTokenBudget(budget: ChunkTokenBudget | undefined): void {
  if (budget === undefined) {
    return;
  }

  if (
    !Number.isSafeInteger(budget.maxTokens) ||
    budget.maxTokens < 1 ||
    budget.maxTokens > 32768 ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._:/@-]{0,127}$/u.test(budget.counter.id)
  ) {
    throw new AppError(
      'CHUNK_TOKEN_BUDGET_INVALID',
      400,
      'Invalid chunk token budget configuration',
    );
  }
}

function countTokens(content: string, budget: ChunkTokenBudget | undefined): number | null {
  if (budget === undefined) {
    return null;
  }

  const tokenCount = budget.counter.count(content);

  if (!Number.isSafeInteger(tokenCount) || tokenCount < 1) {
    throw new AppError('CHUNK_TOKEN_COUNT_INVALID', 422, 'Chunk token count is invalid');
  }

  if (tokenCount > budget.maxTokens) {
    throw new AppError(
      'CHUNK_TOKEN_BUDGET_EXCEEDED',
      422,
      'Chunk exceeds the configured token budget',
    );
  }

  return tokenCount;
}

export function buildDocumentChunks(
  document: KnowledgeDocument,
  source: KnowledgeSource,
  options: BuildDocumentChunksOptions = {},
): CreateDocumentChunkInput[] {
  const searchable = buildSearchableDocument(document);

  // Establish identity against the stored source.
  // Document metadata alone is not sufficient.
  if (
    source.id !== searchable.sourceId ||
    source.sourceSystem !== searchable.sourceSystem ||
    source.entityType !== searchable.entityType ||
    source.externalId !== searchable.externalId ||
    source.status !== 'active'
  ) {
    throw invalidSource();
  }

  const documentTimestamp = document.sourceUpdatedAt?.getTime();

  const sourceTimestamp = source.sourceUpdatedAt?.getTime();

  if (
    documentTimestamp === undefined ||
    sourceTimestamp === undefined ||
    !Number.isFinite(documentTimestamp) ||
    !Number.isFinite(sourceTimestamp) ||
    sourceTimestamp < documentTimestamp
  ) {
    throw invalidSource();
  }

  const tokenBudget = options.tokenBudget;

  validateTokenBudget(tokenBudget);

  const result = chunkSearchableText(searchable.content, options.chunking);

  const searchableContentHash = createChunkContentHash(result.content);

  const sourceRevisionTimestamp = new Date(documentTimestamp).toISOString();

  return result.chunks.map((chunk) => {
    const contentHash = createChunkContentHash(chunk.content);

    const tokenCount = countTokens(chunk.content, tokenBudget);

    const citationRef = [
      searchable.sourceRef,
      `r${searchable.revision}`,
      `o${chunk.startOffset}-${chunk.endOffset}`,
      contentHash,
    ].join(':');

    return {
      chunkIndex: chunk.chunkIndex,

      content: chunk.content,

      contentHash,

      tokenCount,

      metadata: {
        metadataVersion: METADATA_VERSION,

        sourceId: searchable.sourceId,

        sourceSystem: searchable.sourceSystem,

        entityType: searchable.entityType,

        externalId: searchable.externalId,

        sourceRef: searchable.sourceRef,

        accessScope: ACCESS_SCOPE,

        documentId: searchable.documentId,

        documentRevision: searchable.revision,

        documentContentHash: searchable.documentContentHash,

        sourceUpdatedAt: sourceRevisionTimestamp,

        normalizerVersion: searchable.normalizerVersion,

        categoryId: searchable.categoryId,

        title: searchable.title,

        citationRef,

        searchableContentHash,

        chunkIndex: chunk.chunkIndex,

        startOffset: chunk.startOffset,

        endOffset: chunk.endOffset,

        offsetUnit: 'utf16_code_units',

        byteLength: chunk.byteLength,

        chunkingPolicyVersion: result.policy.version,

        chunkingStrategy: result.policy.strategy,

        budgetUnit: result.policy.budgetUnit,

        maxChunkBytes: result.policy.maxChunkBytes,

        overlapBytes: result.policy.overlapBytes,

        maxChunks: result.policy.maxChunks,

        tokenCounterId: tokenBudget?.counter.id ?? null,

        maxTokensPerChunk: tokenBudget?.maxTokens ?? null,
      },
    };
  });
}
