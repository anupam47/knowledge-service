import { z } from 'zod';

import { AppError } from '../../../shared/errors/app-error.js';

import type { JsonObject } from '../../../shared/types/json.types.js';

const answerSchema = z.string().trim().min(1).max(3000);

const citationIdSchema = z.string().regex(/^E[1-5]$/u);

const ragAnswerSchema = z.discriminatedUnion('status', [
  z
    .object({
      status: z.literal('answered'),

      answer: answerSchema,

      citationIds: z
        .array(citationIdSchema)
        .min(1)
        .max(5)
        .refine((ids) => new Set(ids).size === ids.length, 'Duplicate citation identifiers'),
    })
    .strict(),

  z
    .object({
      status: z.literal('insufficient_evidence'),

      answer: answerSchema,

      citationIds: z.array(citationIdSchema).length(0),
    })
    .strict(),
]);

export type RagAnswer = z.infer<typeof ragAnswerSchema>;

export const RAG_ANSWER_JSON_SCHEMA = {
  type: 'object',

  properties: {
    status: {
      type: 'string',
      enum: ['answered', 'insufficient_evidence'],
    },

    answer: {
      type: 'string',
    },

    citationIds: {
      type: 'array',
      items: {
        type: 'string',
      },
    },
  },

  required: ['status', 'answer', 'citationIds'],

  additionalProperties: false,
} satisfies JsonObject;

function invalidResponse(): AppError {
  return new AppError(
    'LLM_PROVIDER_INVALID_RESPONSE',
    502,
    'Language model returned an invalid answer',
  );
}

export function parseRagAnswer(text: string): RagAnswer {
  let value: unknown;

  try {
    value = JSON.parse(text) as unknown;
  } catch {
    throw invalidResponse();
  }

  const parsed = ragAnswerSchema.safeParse(value);

  if (!parsed.success) {
    throw invalidResponse();
  }

  return parsed.data;
}
