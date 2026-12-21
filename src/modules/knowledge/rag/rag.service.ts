import type { LlmProvider } from '../../../integrations/llm/llm.provider.js';

import type { CatalogClient } from '../../../integrations/taans/catalog.client.js';

import { requireAuthContext } from '../../../shared/authorization/auth-context.js';

import type { CatalogRetriever } from '../retrieval/catalog-retriever.js';

import { buildGroundedPrompt } from './grounded-prompt.builder.js';

import { readLiveCommerceFacts, type LiveCommerceResult } from './live-commerce-facts.js';

import { parseRagAnswer, RAG_ANSWER_JSON_SCHEMA } from './rag-answer.contract.js';

import { resolveRagCitations, type GroundedRagAnswer } from './rag-citations.js';

export interface RagResult extends GroundedRagAnswer {
  commerce: LiveCommerceResult | null;
}

export class RagService {
  constructor(
    private readonly retriever: Pick<CatalogRetriever, 'retrieve'>,
    private readonly llm: LlmProvider,
    private readonly catalog: Pick<CatalogClient, 'getProductsPage'>,
  ) {}

  async answer(
    authorization: Parameters<CatalogRetriever['retrieve']>[0],
    input: unknown,
    includeCommerce = false,
  ): Promise<RagResult> {
    const retrieval = await this.retriever.retrieve(authorization, input);

    let prompt = buildGroundedPrompt(retrieval.query, retrieval.chunks);

    if (!prompt) {
      return {
        status: 'insufficient_evidence',
        answer: 'There is not enough catalogue evidence to answer this question.',
        citations: [],
        commerce: null,
      };
    }

    let commerce: LiveCommerceResult | null = null;

    if (includeCommerce) {
      commerce = await readLiveCommerceFacts(this.catalog, prompt.evidence);

      if (commerce.facts.length > 0) {
        prompt =
          buildGroundedPrompt(
            retrieval.query,
            prompt.evidence.map((item) => item.chunk),
            commerce.facts,
          ) ?? prompt;
      }
    }

    requireAuthContext(authorization);

    const response = await this.llm.generate({
      systemInstruction: prompt.systemInstruction,
      userContent: prompt.userContent,
      responseSchema: RAG_ANSWER_JSON_SCHEMA,
    });

    const parsed = parseRagAnswer(response);

    return {
      ...resolveRagCitations(parsed, prompt.evidence),
      commerce,
    };
  }
}
