import type { JsonObject } from '../../shared/types/json.types.js';

export interface LlmGenerationInput {
  readonly systemInstruction: string;
  readonly userContent: string;
  readonly responseSchema: JsonObject;
}

export interface LlmProvider {
  generate(input: LlmGenerationInput, signal?: AbortSignal): Promise<string>;
}
