import { describe, expect, it, vi } from 'vitest';

import { parseEnv } from '../../src/config/env.js';

import { createCatalogIntegration } from '../../src/integrations/taans/catalog.integration.js';

function product(id: number) {
  return {
    _id: id.toString(16).padStart(24, '0'),
    name: `Product ${id}`,
    slug: `product-${id}`,
    category: '507f1f77bcf86cd799439011',
    price: 100,
    isActive: true,
    isDeleted: false,
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function pageResponse(page: number, totalProducts: number): Response {
  return new Response(
    JSON.stringify({
      success: true,
      totalproduct: totalProducts,
      totalpage: totalProducts,
      page,
      count: 1,
      data: [product(page)],
    }),
    {
      headers: {
        'content-type': 'application/json',
      },
    },
  );
}

describe('Configured catalogue integration', () => {
  it('uses the configured base URL and pagination settings', async () => {
    const env = parseEnv({
      TAANS_CATALOG_BASE_URL: 'https://catalog.example/api/v1',
      TAANS_CATALOG_PAGE_SIZE: '1',
      TAANS_CATALOG_MAX_PAGES: '2',
      TAANS_CATALOG_MAX_PRODUCTS: '2',
    });

    const fetcher = vi.fn<typeof fetch>();

    fetcher.mockResolvedValueOnce(pageResponse(1, 2)).mockResolvedValueOnce(pageResponse(2, 2));

    const integration = createCatalogIntegration(env, fetcher);

    const result = await integration.pagination.scanProducts();

    expect(result.complete).toBe(true);
    expect(result.totalProducts).toBe(2);
    expect(result.pagesFetched).toBe(2);

    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      'https://catalog.example/api/v1/products?page=1&limit=1',
      'https://catalog.example/api/v1/products?page=2&limit=1',
    ]);
  });

  it('applies the configured maximum product count', async () => {
    const env = parseEnv({
      TAANS_CATALOG_PAGE_SIZE: '1',
      TAANS_CATALOG_MAX_PRODUCTS: '1',
    });

    const fetcher = vi.fn<typeof fetch>();

    fetcher.mockResolvedValue(pageResponse(1, 2));

    const integration = createCatalogIntegration(env, fetcher);

    await expect(integration.pagination.scanProducts()).rejects.toMatchObject({
      code: 'CATALOG_SCAN_LIMIT_EXCEEDED',
    });

    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('exposes the configured category client', async () => {
    const env = parseEnv({
      TAANS_CATALOG_BASE_URL: 'https://catalog.example/api/v1',
    });

    const fetcher = vi.fn<typeof fetch>();

    fetcher.mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          count: 0,
          data: [],
        }),
        {
          headers: {
            'content-type': 'application/json',
          },
        },
      ),
    );

    const integration = createCatalogIntegration(env, fetcher);

    await expect(integration.client.getCategories()).resolves.toEqual({
      count: 0,
      items: [],
    });

    expect(fetcher.mock.calls[0]?.[0]).toBe('https://catalog.example/api/v1/categories');
  });
});
