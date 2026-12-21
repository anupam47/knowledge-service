import { z } from 'zod';

import { EnvironmentError } from './env.js';

const embeddingEnvSchema = z
  .object({
    GEMINI_API_KEY: z
      .string()
      .min(10)
      .max(512)
      .regex(/^[!-~]+$/u),

    GEMINI_EMBEDDING_TIMEOUT_MS: z.coerce.number().int().min(100).max(60000).default(15000),

    GEMINI_EMBEDDING_MAX_BATCH_SIZE: z.coerce.number().int().min(1).max(16).default(8),

    GEMINI_EMBEDDING_MAX_INPUT_BYTES: z.coerce.number().int().min(256).max(16384).default(8192),

    GEMINI_EMBEDDING_MAX_INPUT_TOKENS: z.coerce.number().int().min(1).max(4096).default(2048),

    GEMINI_EMBEDDING_REQUESTS_PER_MINUTE: z.coerce.number().int().min(1).max(100).default(20),

    GEMINI_EMBEDDING_TOKENS_PER_MINUTE: z.coerce.number().int().min(1).max(30000).default(10000),

    GEMINI_EMBEDDING_REQUESTS_PER_DAY: z.coerce.number().int().min(1).max(1000).default(200),
  })
  .superRefine((value, context) => {
    if (value.GEMINI_EMBEDDING_MAX_INPUT_TOKENS > value.GEMINI_EMBEDDING_TOKENS_PER_MINUTE) {
      context.addIssue({
        code: 'custom',
        path: ['GEMINI_EMBEDDING_MAX_INPUT_TOKENS'],
        message: 'Input token limit exceeds the minute token budget',
      });
    }
  });

export function parseEmbeddingEnv(input: Record<string, string | undefined>) {
  const result = embeddingEnvSchema.safeParse(input);

  if (!result.success) {
    const fields = [
      ...new Set(result.error.issues.map((issue) => issue.path.map(String).join('.'))),
    ];

    throw new EnvironmentError(fields);
  }

  return result.data;
}

export type EmbeddingEnvironment = ReturnType<typeof parseEmbeddingEnv>;
