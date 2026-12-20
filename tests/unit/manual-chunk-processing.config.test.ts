import { describe, expect, it } from 'vitest';

import { parseChunkProcessingArguments } from '../../src/modules/knowledge/chunks/manual-chunk-processing.config.js';

describe('Manual chunk processing arguments', () => {
  it('applies bounded pending-document defaults', () => {
    expect(parseChunkProcessingArguments([])).toEqual({
      entityType: 'all',

      limit: 5,

      includeExisting: false,
    });
  });

  it('supports explicit category reprocessing', () => {
    expect(
      parseChunkProcessingArguments([
        '--entity-type',
        'category',

        '--limit',
        '3',

        '--include-existing',
      ]),
    ).toEqual({
      entityType: 'category',

      limit: 3,

      includeExisting: true,
    });
  });

  const invalidCases = [
    {
      name: 'zero limit',

      args: ['--limit', '0'],
    },
    {
      name: 'excessive limit',

      args: ['--limit', '101'],
    },
    {
      name: 'decimal limit',

      args: ['--limit', '5.5'],
    },
    {
      name: 'negative limit',

      args: ['--limit=-1'],
    },
    {
      name: 'unknown entity type',

      args: ['--entity-type', 'unknown'],
    },
    {
      name: 'duplicate limit',

      args: ['--limit', '1', '--limit', '2'],
    },
    {
      name: 'duplicate include-existing option',

      args: ['--include-existing', '--include-existing'],
    },
    {
      name: 'unknown option',

      args: ['--unknown'],
    },
    {
      name: 'positional argument',

      args: ['product'],
    },
  ];

  it.each(invalidCases)('rejects $name', ({ args }) => {
    expect(() => {
      parseChunkProcessingArguments(args);
    }).toThrow();
  });
});
