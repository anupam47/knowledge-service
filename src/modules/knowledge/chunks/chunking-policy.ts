import { AppError } from '../../../shared/errors/app-error.js';

export type ChunkingStrategy = 'fixed' | 'overlap' | 'structured';

export interface ChunkingOptions {
  strategy?: ChunkingStrategy;

  maxChunkBytes?: number;

  overlapBytes?: number;

  maxChunks?: number;
}

export interface ChunkingPolicy {
  version: 1;

  budgetUnit: 'utf8_bytes';

  strategy: ChunkingStrategy;

  maxChunkBytes: number;

  overlapBytes: number;

  maxChunks: number;
}

export const DEFAULT_MAX_CHUNK_BYTES = 1024;

export const MAX_CHUNKS_PER_DOCUMENT = 500;

function invalidPolicy(): AppError {
  return new AppError('CHUNKING_POLICY_INVALID', 400, 'Invalid document chunking configuration');
}

export function resolveChunkingPolicy(options: ChunkingOptions = {}): ChunkingPolicy {
  const strategy = options.strategy ?? 'structured';

  if (strategy !== 'fixed' && strategy !== 'overlap' && strategy !== 'structured') {
    throw invalidPolicy();
  }

  const maxChunkBytes = options.maxChunkBytes ?? DEFAULT_MAX_CHUNK_BYTES;

  if (!Number.isSafeInteger(maxChunkBytes) || maxChunkBytes < 32 || maxChunkBytes > 8192) {
    throw invalidPolicy();
  }

  const overlapBytes =
    options.overlapBytes ?? (strategy === 'fixed' ? 0 : Math.floor(maxChunkBytes / 8));

  if (
    !Number.isSafeInteger(overlapBytes) ||
    overlapBytes < 0 ||
    overlapBytes > Math.floor(maxChunkBytes / 2)
  ) {
    throw invalidPolicy();
  }

  if (strategy === 'fixed' && overlapBytes !== 0) {
    throw invalidPolicy();
  }

  if (strategy === 'overlap' && overlapBytes === 0) {
    throw invalidPolicy();
  }

  const maxChunks = options.maxChunks ?? MAX_CHUNKS_PER_DOCUMENT;

  if (!Number.isSafeInteger(maxChunks) || maxChunks < 1 || maxChunks > MAX_CHUNKS_PER_DOCUMENT) {
    throw invalidPolicy();
  }

  return {
    version: 1,

    budgetUnit: 'utf8_bytes',

    strategy,

    maxChunkBytes,

    overlapBytes,

    maxChunks,
  };
}
