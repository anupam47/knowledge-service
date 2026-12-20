import type { JsonObject } from '../../../shared/types/json.types.js';

export interface EmbeddingProfileIdentity {
  provider: string;
  model: string;
  dimensions: number;
  configurationVersion: number;
}

export interface CreateEmbeddingProfileInput extends EmbeddingProfileIdentity {
  configuration: JsonObject;
}

export interface EmbeddingProfile extends CreateEmbeddingProfileInput {
  id: string;
  createdAt: Date;
}

export interface EmbeddingProfileRow {
  id: string;
  provider: string;
  model: string;
  dimensions: number;
  configuration_version: number;
  configuration: JsonObject;
  created_at: Date;
}
