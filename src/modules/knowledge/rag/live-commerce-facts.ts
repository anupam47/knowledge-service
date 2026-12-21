import type { CatalogClient } from '../../../integrations/taans/catalog.client.js';

import { AppError } from '../../../shared/errors/app-error.js';

import type { RagEvidence } from './grounded-prompt.builder.js';

const LIVE_LOOKUP_PAGE_SIZE = 100;

export interface LiveCommerceFact {
  externalId: string;
  price: number;
  salePrice: number | null;
  currency: string | null;
  stock: number | null;
  sourceUpdatedAt: string;
  verifiedAt: string;
}

export interface LiveCommerceResult {
  facts: LiveCommerceFact[];
  unavailableProductIds: string[];
}

export async function readLiveCommerceFacts(
  catalog: Pick<CatalogClient, 'getProductsPage'>,
  evidence: readonly RagEvidence[],
): Promise<LiveCommerceResult> {
  const productIds = [
    ...new Set(
      evidence
        .filter((item) => item.chunk.entityType === 'product')
        .map((item) => item.chunk.externalId),
    ),
  ];

  if (productIds.length === 0) {
    return {
      facts: [],
      unavailableProductIds: [],
    };
  }

  try {
    const page = await catalog.getProductsPage(1, LIVE_LOOKUP_PAGE_SIZE);

    const verifiedAt = new Date().toISOString();

    const facts: LiveCommerceFact[] = [];

    const unavailableProductIds: string[] = [];

    for (const externalId of productIds) {
      const matches = page.items.filter((product) => product.externalId === externalId);

      const product = matches[0];

      if (matches.length !== 1 || !product) {
        unavailableProductIds.push(externalId);

        continue;
      }

      facts.push({
        externalId,
        price: product.commerce.price,
        salePrice: product.commerce.salePrice,
        currency: product.commerce.currency,
        stock: product.commerce.stock,
        sourceUpdatedAt: product.sourceUpdatedAt,
        verifiedAt,
      });
    }

    return {
      facts,
      unavailableProductIds,
    };
  } catch (error: unknown) {
    if (!(error instanceof AppError)) {
      throw error;
    }

    return {
      facts: [],
      unavailableProductIds: productIds,
    };
  }
}
