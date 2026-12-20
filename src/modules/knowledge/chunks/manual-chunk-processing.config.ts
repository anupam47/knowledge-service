import { parseArgs } from 'node:util';

import { AppError } from '../../../shared/errors/app-error.js';

import type { ChunkCandidateSelection } from './chunk-candidate.repository.js';

function invalidArguments(): AppError {
  return new AppError(
    'CHUNK_PROCESSING_INVALID_ARGUMENTS',
    400,
    'Expected valid entity type and document limit between 1 and 100',
  );
}

export function parseChunkProcessingArguments(args: readonly string[]): ChunkCandidateSelection {
  try {
    const parsed = parseArgs({
      args: [...args],

      options: {
        'entity-type': {
          type: 'string',

          default: 'all',
        },

        limit: {
          type: 'string',

          default: '5',
        },

        'include-existing': {
          type: 'boolean',

          default: false,
        },
      },

      strict: true,

      allowPositionals: false,

      tokens: true,
    });

    const seen = new Set<string>();

    for (const token of parsed.tokens) {
      if (token.kind !== 'option') {
        continue;
      }

      if (seen.has(token.name)) {
        throw invalidArguments();
      }

      seen.add(token.name);
    }

    const entityType = parsed.values['entity-type'] ?? 'all';

    if (entityType !== 'all' && entityType !== 'product' && entityType !== 'category') {
      throw invalidArguments();
    }

    const rawLimit = parsed.values.limit ?? '5';

    if (!/^(?:[1-9][0-9]?|100)$/u.test(rawLimit)) {
      throw invalidArguments();
    }

    return {
      entityType,

      limit: Number(rawLimit),

      includeExisting: parsed.values['include-existing'] ?? false,
    };
  } catch {
    throw invalidArguments();
  }
}
