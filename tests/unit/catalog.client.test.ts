import { describe, expect, it, vi } from 'vitest';

import { CatalogClient } from '../../src/integrations/taans/catalog.client.js';

const BASE_URL = 'https://taans.example/api/v1';

const category = {
  _id: '507f1f77bcf86cd799439011',
  name: 'Electronics',
  slug: 'electronics',
  isActive: true,
  isDeleted: false,
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const product = {
  _id: '507f1f77bcf86cd799439012',
  name: 'Headphones',
  slug: 'headphones',
  category: category._id,
  description: 'Wireless headphones',
  price: 1999,
  stock: 5,
  currency: 'INR',
  isActive: true,
  isDeleted: false,
  updatedAt: '2026-01-01T00:00:00.000Z',
  costPrice: 999,
};

const productPage = {
  success: true,
  totalproduct: 1,
  page: 1,
  totalpage: 1,
  count: 1,
  data: [product],
};

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    headers: {
      'content-type': 'application/json',
    },
  });
}

function createClient(timeoutMs = 5000) {
  const fetcher = vi.fn<typeof fetch>();

  const client = new CatalogClient(
    {
      baseUrl: BASE_URL,
      timeoutMs,
    },
    fetcher,
  );

  return { client, fetcher };
}

describe('Taans catalogue HTTP client', () => {
  it('fetches and maps a product page', async () => {
    const { client, fetcher } = createClient();

    fetcher.mockResolvedValue(jsonResponse(productPage));

    const result = await client.getProductsPage();

    expect(result.page).toBe(1);
    expect(result.pageSize).toBe(20);
    expect(result.totalProducts).toBe(1);
    expect(result.totalPages).toBe(1);
    expect(result.count).toBe(1);

    expect(result.items[0]?.externalId).toBe(product._id);
    expect(result.items[0]?.knowledge.name).toBe('Headphones');

    expect(JSON.stringify(result)).not.toContain('costPrice');

    expect(fetcher).toHaveBeenCalledExactlyOnceWith(
      `${BASE_URL}/products?page=1&limit=20`,
      expect.objectContaining({
        method: 'GET',
        headers: {
          Accept: 'application/json',
        },
        redirect: 'manual',
        cache: 'no-store',
      }),
    );
  });

  it('supports an empty catalogue', async () => {
    const { client, fetcher } = createClient();

    fetcher.mockResolvedValue(
      jsonResponse({
        success: true,
        totalproduct: 0,
        totalpage: 0,
        page: 1,
        count: 0,
        data: [],
      }),
    );

    const result = await client.getProductsPage();

    expect(result.items).toEqual([]);
    expect(result.totalProducts).toBe(0);
  });

  it('supports custom pagination', async () => {
    const { client, fetcher } = createClient();

    fetcher.mockResolvedValue(
      jsonResponse({
        ...productPage,
        page: 2,
        totalproduct: 21,
        totalpage: 2,
      }),
    );

    const result = await client.getProductsPage(2, 20);

    expect(result.page).toBe(2);
    expect(result.count).toBe(1);
    expect(fetcher.mock.calls[0]?.[0]).toBe(`${BASE_URL}/products?page=2&limit=20`);
  });

  it.each([
    { page: 0, limit: 20 },
    { page: -1, limit: 20 },
    { page: 1.5, limit: 20 },
    { page: 10001, limit: 20 },
    { page: 1, limit: 0 },
    { page: 1, limit: 101 },
    { page: 1, limit: Infinity },
  ])('rejects invalid pagination $page / $limit', async ({ page, limit }) => {
    const { client, fetcher } = createClient();

    await expect(client.getProductsPage(page, limit)).rejects.toMatchObject({
      code: 'CATALOG_INVALID_PAGINATION',
      statusCode: 400,
    });

    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    { page: 2, totalproduct: 21, totalpage: 2 },
    { totalproduct: 21, totalpage: 1 },
    { totalproduct: 20, totalpage: 1 },
  ])('rejects inconsistent response pagination', async (metadata) => {
    const { client, fetcher } = createClient();

    fetcher.mockResolvedValue(
      jsonResponse({
        ...productPage,
        ...metadata,
      }),
    );

    await expect(client.getProductsPage()).rejects.toMatchObject({
      code: 'CATALOG_INVALID_RESPONSE',
      statusCode: 502,
    });
  });

  it('rejects inactive upstream products', async () => {
    const { client, fetcher } = createClient();

    fetcher.mockResolvedValue(
      jsonResponse({
        ...productPage,
        data: [
          {
            ...product,
            isActive: false,
          },
        ],
      }),
    );

    await expect(client.getProductsPage()).rejects.toMatchObject({
      code: 'CATALOG_INVALID_RESPONSE',
      statusCode: 502,
    });
  });

  it('fetches and maps categories', async () => {
    const { client, fetcher } = createClient();

    fetcher.mockResolvedValue(
      jsonResponse({
        success: true,
        count: 1,
        data: [category],
      }),
    );

    const result = await client.getCategories();

    expect(result.count).toBe(1);
    expect(result.items[0]?.externalId).toBe(category._id);

    expect(fetcher.mock.calls[0]?.[0]).toBe(`${BASE_URL}/categories`);
  });

  it('rejects malformed category responses', async () => {
    const { client, fetcher } = createClient();

    fetcher.mockResolvedValue(
      jsonResponse({
        success: true,
        count: 2,
        data: [category],
      }),
    );

    await expect(client.getCategories()).rejects.toMatchObject({
      code: 'CATALOG_INVALID_RESPONSE',
      statusCode: 502,
    });
  });

  it('preserves Retry-After metadata on rate limiting', async () => {
    const { client, fetcher } = createClient();

    fetcher.mockResolvedValue(
      new Response('Rate limited', {
        status: 429,
        headers: {
          'retry-after': '30',
        },
      }),
    );

    await expect(client.getProductsPage()).rejects.toMatchObject({
      code: 'CATALOG_RATE_LIMITED',
      statusCode: 503,
      retryAfterMs: 30_000,
    });

    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('handles rate limiting without Retry-After', async () => {
    const { client, fetcher } = createClient();

    fetcher.mockResolvedValue(new Response(null, { status: 429 }));

    await expect(client.getCategories()).rejects.toMatchObject({
      code: 'CATALOG_RATE_LIMITED',
      retryAfterMs: null,
    });
  });

  it.each([401, 403])('handles rejected public catalogue access %s', async (status) => {
    const { client, fetcher } = createClient();

    fetcher.mockResolvedValue(new Response(null, { status }));

    await expect(client.getProductsPage()).rejects.toMatchObject({
      code: 'CATALOG_ACCESS_DENIED',
      statusCode: 502,
    });
  });

  it.each([302, 404])('rejects unexpected upstream status %s', async (status) => {
    const { client, fetcher } = createClient();

    fetcher.mockResolvedValue(new Response(null, { status }));

    await expect(client.getProductsPage()).rejects.toMatchObject({
      code: 'CATALOG_INVALID_RESPONSE',
      statusCode: 502,
    });
  });

  it.each([500, 502, 503, 504])('handles upstream failure %s', async (status) => {
    const { client, fetcher } = createClient();

    fetcher.mockResolvedValue(new Response(null, { status }));

    await expect(client.getCategories()).rejects.toMatchObject({
      code: 'CATALOG_SERVICE_UNAVAILABLE',
      statusCode: 503,
    });
  });

  it('rejects non-JSON responses', async () => {
    const { client, fetcher } = createClient();

    fetcher.mockResolvedValue(
      new Response('<html>Error</html>', {
        headers: {
          'content-type': 'text/html',
        },
      }),
    );

    await expect(client.getCategories()).rejects.toMatchObject({
      code: 'CATALOG_INVALID_RESPONSE',
      statusCode: 502,
    });
  });

  it('rejects oversized responses', async () => {
    const { client, fetcher } = createClient();

    fetcher.mockResolvedValue(
      new Response('{}', {
        headers: {
          'content-type': 'application/json',
          'content-length': String(4 * 1024 * 1024 + 1),
        },
      }),
    );

    await expect(client.getProductsPage()).rejects.toMatchObject({
      code: 'CATALOG_INVALID_RESPONSE',
      statusCode: 502,
    });
  });

  it('handles network failures without leaking details', async () => {
    const { client, fetcher } = createClient();

    fetcher.mockRejectedValue(new Error('Internal connection details'));

    await expect(client.getCategories()).rejects.toMatchObject({
      code: 'CATALOG_SERVICE_UNAVAILABLE',
      message: 'Catalogue service is temporarily unavailable',
    });
  });

  it('handles HTTP request timeout', async () => {
    const { client, fetcher } = createClient(20);

    fetcher.mockImplementation(
      (_input, options) =>
        new Promise<Response>((_resolve, reject) => {
          options?.signal?.addEventListener(
            'abort',
            () => {
              reject(new Error('Request aborted'));
            },
            { once: true },
          );
        }),
    );

    await expect(client.getCategories()).rejects.toMatchObject({
      code: 'CATALOG_SERVICE_TIMEOUT',
      statusCode: 504,
    });
  });

  it.each([0, -1, 1.5, Infinity, 30001])('rejects invalid timeout %s', (timeoutMs) => {
    expect(
      () =>
        new CatalogClient({
          baseUrl: BASE_URL,
          timeoutMs,
        }),
    ).toThrow(RangeError);
  });

  it.each([
    'invalid-url',
    'ftp://example.test',
    'https://user:password@example.test',
    'https://example.test?token=secret',
    'https://example.test#fragment',
  ])('rejects an invalid catalogue base URL', (baseUrl) => {
    expect(() => new CatalogClient({ baseUrl })).toThrow('Invalid catalogue service base URL');
  });
});
