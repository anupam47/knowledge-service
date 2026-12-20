import type { EmbeddingProfile, EmbeddingProfileRow } from './embedding.types.js';

export function toEmbeddingProfile(row: EmbeddingProfileRow): EmbeddingProfile {
  return {
    id: row.id,
    provider: row.provider,
    model: row.model,
    dimensions: row.dimensions,
    configurationVersion: row.configuration_version,
    configuration: row.configuration,
    createdAt: row.created_at,
  };
}
