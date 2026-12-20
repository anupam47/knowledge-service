import { createHash } from 'node:crypto';

import type { JsonObject } from '../../../shared/types/json.types.js';

interface DocumentHashInput {
  title: string;
  content: string;
  metadata: JsonObject;
}

function canonicalizeJson(_key: string, value: unknown): unknown {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return value;
  }

  const entries = Object.entries(value as Record<string, unknown>);

  entries.sort(([left], [right]) => {
    if (left < right) {
      return -1;
    }

    if (left > right) {
      return 1;
    }

    return 0;
  });

  return Object.fromEntries(entries);
}

export function createDocumentContentHash(input: DocumentHashInput): string {
  const canonicalContent = JSON.stringify(
    {
      title: input.title,
      content: input.content,
      metadata: input.metadata,
    },
    canonicalizeJson,
  );

  return createHash('sha256').update(canonicalContent, 'utf8').digest('hex');
}
