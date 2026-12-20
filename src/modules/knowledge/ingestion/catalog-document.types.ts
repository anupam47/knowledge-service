import type { JsonObject } from '../../../shared/types/json.types.js';

import type { SourceUpsertInput } from '../sources/source.types.js';

export interface NormalizedCatalogDocument {
  source: SourceUpsertInput;
  title: string;
  content: string;
  contentHash: string;
  metadata: JsonObject;
}
