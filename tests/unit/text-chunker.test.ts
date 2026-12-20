import { describe, expect, it } from 'vitest';

import {
  resolveChunkingPolicy,
  type ChunkingOptions,
} from '../../src/modules/knowledge/chunks/chunking-policy.js';

import { chunkSearchableText } from '../../src/modules/knowledge/chunks/text-chunker.js';

describe('Chunking policy', () => {
  it('provides versioned structure-aware defaults', () => {
    expect(resolveChunkingPolicy()).toEqual({
      version: 1,

      budgetUnit: 'utf8_bytes',

      strategy: 'structured',

      maxChunkBytes: 1024,

      overlapBytes: 128,

      maxChunks: 500,
    });
  });

  it('disables overlap by default for fixed chunking', () => {
    expect(
      resolveChunkingPolicy({
        strategy: 'fixed',
      }).overlapBytes,
    ).toBe(0);
  });

  const invalidPolicies: {
    name: string;

    options: ChunkingOptions;
  }[] = [
    {
      name: 'undersized chunk budget',
      options: {
        maxChunkBytes: 31,
      },
    },
    {
      name: 'oversized chunk budget',
      options: {
        maxChunkBytes: 8193,
      },
    },
    {
      name: 'excessive overlap',
      options: {
        maxChunkBytes: 64,
        overlapBytes: 33,
      },
    },
    {
      name: 'overlap with fixed strategy',
      options: {
        strategy: 'fixed',
        overlapBytes: 10,
      },
    },
    {
      name: 'missing overlap for overlap strategy',
      options: {
        strategy: 'overlap',
        overlapBytes: 0,
      },
    },
    {
      name: 'excessive chunk count',
      options: {
        maxChunks: 501,
      },
    },
  ];

  it.each(invalidPolicies)('rejects $name', ({ options }) => {
    expect(() => {
      resolveChunkingPolicy(options);
    }).toThrow('Invalid document chunking configuration');
  });
});

describe('Text chunking engine', () => {
  it('does not oversplit short product documents', () => {
    const input = 'Product: Cotton Shirt\n' + 'Material: Cotton';

    const result = chunkSearchableText(input);

    expect(result.chunks).toHaveLength(1);

    expect(result.chunks[0]?.content).toBe(input);
  });

  it('splits fixed-length chunks without data loss', () => {
    const input = 'a'.repeat(70);

    const result = chunkSearchableText(input, {
      strategy: 'fixed',

      maxChunkBytes: 32,
    });

    expect(result.chunks.map((chunk) => chunk.byteLength)).toEqual([32, 32, 6]);

    expect(result.chunks.map((chunk) => chunk.content).join('')).toBe(input);
  });

  it('preserves configured overlapping context', () => {
    const result = chunkSearchableText('abcdefghijklmnopqrstuvwxyz'.repeat(3), {
      strategy: 'overlap',

      maxChunkBytes: 32,

      overlapBytes: 8,
    });

    const first = result.chunks[0];

    const second = result.chunks[1];

    expect(first?.endOffset).toBe(32);

    expect(second?.startOffset).toBe(24);

    expect(first?.content.slice(-8)).toBe(second?.content.slice(0, 8));
  });

  it('prefers product field boundaries', () => {
    const firstLine = 'Product: Cotton Shirt\n';

    const result = chunkSearchableText(
      firstLine + 'Description: Breathable fabric\n' + 'Material: Cotton',
      {
        strategy: 'structured',

        maxChunkBytes: 40,

        overlapBytes: 0,
      },
    );

    expect(result.chunks[0]?.content).toBe(firstLine);

    expect(result.chunks.map((chunk) => chunk.content).join('')).toBe(result.content);
  });

  it('preserves complete Unicode graphemes', () => {
    const grapheme = '👩‍💻';

    const input = grapheme.repeat(12);

    const result = chunkSearchableText(input, {
      strategy: 'fixed',

      maxChunkBytes: 32,
    });

    for (const chunk of result.chunks) {
      expect(chunk.content).toBe(grapheme.repeat(2));

      expect(chunk.byteLength).toBeLessThanOrEqual(32);
    }

    expect(result.chunks.map((chunk) => chunk.content).join('')).toBe(input);
  });

  it('preserves offsets within normalized document content', () => {
    const result = chunkSearchableText(
      '  Product: Cotton Shirt\r\n' + 'Description: Comfortable fabric ',
      {
        strategy: 'structured',

        maxChunkBytes: 32,

        overlapBytes: 0,
      },
    );

    for (const chunk of result.chunks) {
      expect(chunk.content).toBe(result.content.slice(chunk.startOffset, chunk.endOffset));
    }
  });

  it('produces deterministic chunks', () => {
    const input = 'Product: Cotton Shirt\n' + 'Description: Comfortable fabric';

    expect(chunkSearchableText(input)).toEqual(chunkSearchableText(input));
  });

  it('rejects excessive overlapping chunk counts', () => {
    expect(() => {
      chunkSearchableText('a'.repeat(64), {
        strategy: 'overlap',

        maxChunkBytes: 32,

        overlapBytes: 16,

        maxChunks: 2,
      });
    }).toThrow('Document exceeds the maximum supported chunk count');
  });

  it('rejects a grapheme larger than the chunk budget', () => {
    expect(() => {
      chunkSearchableText('a' + '\u0301'.repeat(40), {
        strategy: 'fixed',

        maxChunkBytes: 32,
      });
    }).toThrow('A text segment exceeds the configured chunk budget');
  });
});

describe('Chunking evidence progression', () => {
  it('drops overlap when a large next grapheme needs more space', () => {
    const grapheme = '👨‍👩‍👧‍👦';

    const input = 'a'.repeat(32) + grapheme;

    const result = chunkSearchableText(input, {
      strategy: 'overlap',

      maxChunkBytes: 32,

      overlapBytes: 16,
    });

    expect(result.chunks).toHaveLength(2);

    expect(result.chunks[1]?.startOffset).toBe(32);

    expect(result.chunks[1]?.content).toBe(grapheme);
  });

  it('ensures every structured chunk advances document coverage', () => {
    const input = 'a'.repeat(15) + '\n' + 'b'.repeat(15) + '\n' + 'c'.repeat(30);

    const result = chunkSearchableText(input, {
      strategy: 'structured',

      maxChunkBytes: 32,

      overlapBytes: 16,
    });

    let coveredUntil = 0;

    for (const chunk of result.chunks) {
      expect(chunk.endOffset).toBeGreaterThan(coveredUntil);

      coveredUntil = chunk.endOffset;
    }

    expect(coveredUntil).toBe(result.content.length);
  });

  it('rejects whitespace-only evidence slices', () => {
    const grapheme = '👩‍👩‍👩‍👩‍👩';

    expect(Buffer.byteLength(grapheme, 'utf8')).toBe(32);

    expect(() => {
      chunkSearchableText(`${grapheme}\n${grapheme}`, {
        strategy: 'fixed',

        maxChunkBytes: 32,
      });
    }).toThrow('Chunk budget produced an empty evidence segment');
  });
});
