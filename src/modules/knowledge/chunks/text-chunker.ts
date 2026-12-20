import { AppError } from '../../../shared/errors/app-error.js';

import {
  resolveChunkingPolicy,
  type ChunkingOptions,
  type ChunkingPolicy,
} from './chunking-policy.js';

import { normalizeSearchableText } from './searchable-text.normalizer.js';

interface Grapheme {
  text: string;

  startOffset: number;

  byteLength: number;
}

export interface TextChunkSlice {
  chunkIndex: number;

  content: string;

  startOffset: number;

  endOffset: number;

  byteLength: number;
}

export interface TextChunkingResult {
  content: string;

  policy: ChunkingPolicy;

  chunks: TextChunkSlice[];
}

const segmenter = new Intl.Segmenter('und', {
  granularity: 'grapheme',
});

function chunkLimitExceeded(): AppError {
  return new AppError(
    'CHUNK_COUNT_LIMIT_EXCEEDED',
    422,
    'Document exceeds the maximum supported chunk count',
  );
}

function segmentTooLarge(): AppError {
  return new AppError(
    'CHUNK_SEGMENT_TOO_LARGE',
    422,
    'A text segment exceeds the configured chunk budget',
  );
}

function createGraphemes(content: string): Grapheme[] {
  return Array.from(segmenter.segment(content), ({ segment, index }) => ({
    text: segment,

    startOffset: index,

    byteLength: Buffer.byteLength(segment, 'utf8'),
  }));
}

function findBoundedEnd(graphemes: readonly Grapheme[], start: number, maxBytes: number): number {
  let end = start;

  let bytes = 0;

  while (end < graphemes.length) {
    const grapheme = graphemes[end];

    if (grapheme === undefined || bytes + grapheme.byteLength > maxBytes) {
      break;
    }

    bytes += grapheme.byteLength;

    end += 1;
  }

  if (end === start) {
    throw segmentTooLarge();
  }

  return end;
}

function findStructuredEnd(
  graphemes: readonly Grapheme[],
  start: number,
  boundedEnd: number,
  maxBytes: number,
  coveredEnd: number,
): number {
  const minimumPreferredBytes = Math.floor(maxBytes / 2);

  let bytes = 0;

  let lastLineBoundary = 0;

  let lastWhitespaceBoundary = 0;

  for (let index = start; index < boundedEnd; index += 1) {
    const grapheme = graphemes[index];

    if (grapheme === undefined) {
      break;
    }

    bytes += grapheme.byteLength;

    // Avoid very small chunks merely because
    // an early field boundary exists.
    if (bytes < minimumPreferredBytes || index + 1 <= coveredEnd) {
      continue;
    }

    if (grapheme.text === '\n') {
      lastLineBoundary = index + 1;
    }

    if (/^\s+$/u.test(grapheme.text)) {
      lastWhitespaceBoundary = index + 1;
    }
  }

  // Prefer product field boundaries, then words,
  // followed by the hard byte-budget boundary.
  return lastLineBoundary || lastWhitespaceBoundary || boundedEnd;
}

function findNextStart(
  graphemes: readonly Grapheme[],
  start: number,
  end: number,
  overlapBytes: number,
): number {
  let nextStart = end;

  let bytes = 0;

  while (nextStart > start + 1) {
    const previous = graphemes[nextStart - 1];

    if (previous === undefined || bytes + previous.byteLength > overlapBytes) {
      break;
    }

    bytes += previous.byteLength;

    nextStart -= 1;
  }

  return nextStart;
}

export function chunkSearchableText(
  input: string,
  options: ChunkingOptions = {},
): TextChunkingResult {
  const policy = resolveChunkingPolicy(options);

  const content = normalizeSearchableText(input);

  const totalBytes = Buffer.byteLength(content, 'utf8');

  // Fail early if the document cannot fit
  // even without overlapping chunks.
  if (totalBytes > policy.maxChunkBytes * policy.maxChunks) {
    throw chunkLimitExceeded();
  }

  const graphemes = createGraphemes(content);

  const chunks: TextChunkSlice[] = [];

  let start = 0;

  let coveredEnd = 0;

  while (start < graphemes.length) {
    if (chunks.length >= policy.maxChunks) {
      throw chunkLimitExceeded();
    }

    let boundedEnd = findBoundedEnd(graphemes, start, policy.maxChunkBytes);

    // A large next grapheme may not fit alongside
    // existing overlap. Drop overlap in this case
    // so the next chunk can introduce new evidence.
    if (boundedEnd <= coveredEnd) {
      start = coveredEnd;

      boundedEnd = findBoundedEnd(graphemes, start, policy.maxChunkBytes);
    }

    const end =
      policy.strategy === 'structured' && boundedEnd < graphemes.length
        ? findStructuredEnd(graphemes, start, boundedEnd, policy.maxChunkBytes, coveredEnd)
        : boundedEnd;

    const first = graphemes[start];

    if (first === undefined) {
      throw segmentTooLarge();
    }

    const startOffset = first.startOffset;

    const endOffset = graphemes[end]?.startOffset ?? content.length;

    const chunkContent = content.slice(startOffset, endOffset);

    if (chunkContent.trim().length === 0) {
      throw new AppError(
        'CHUNK_EMPTY_SLICE',
        422,
        'Chunk budget produced an empty evidence segment',
      );
    }

    chunks.push({
      chunkIndex: chunks.length,

      content: chunkContent,

      startOffset,

      endOffset,

      byteLength: Buffer.byteLength(chunkContent, 'utf8'),
    });

    coveredEnd = end;

    if (end === graphemes.length) {
      break;
    }

    start = findNextStart(graphemes, start, end, policy.overlapBytes);
  }

  return {
    content,

    policy,

    chunks,
  };
}
