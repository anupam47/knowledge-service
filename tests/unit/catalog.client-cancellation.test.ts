import { describe, expect, it, vi } from 'vitest';

import { CatalogClient } from '../../src/integrations/taans/catalog.client.js';

describe('Catalogue HTTP client external cancellation', () => {
  it('does not start an already cancelled request', async () => {
    const fetcher = vi.fn<typeof fetch>();

    const client = new CatalogClient(
      {
        baseUrl: 'https://taans.example/api/v1',
      },
      fetcher,
    );

    const controller = new AbortController();

    controller.abort();

    await expect(client.getProductsPage(1, 20, controller.signal)).rejects.toMatchObject({
      code: 'CATALOG_REQUEST_CANCELLED',
      statusCode: 503,
    });

    expect(fetcher).not.toHaveBeenCalled();
  });

  it('cancels an active catalogue request', async () => {
    const fetcher = vi.fn<typeof fetch>();

    fetcher.mockImplementation(
      (_input, options) =>
        new Promise<Response>((_resolve, reject) => {
          options?.signal?.addEventListener(
            'abort',
            () => {
              reject(new Error('HTTP request aborted'));
            },
            { once: true },
          );
        }),
    );

    const client = new CatalogClient(
      {
        baseUrl: 'https://taans.example/api/v1',
      },
      fetcher,
    );

    const controller = new AbortController();

    const pending = client.getProductsPage(1, 20, controller.signal);

    controller.abort();

    await expect(pending).rejects.toMatchObject({
      code: 'CATALOG_REQUEST_CANCELLED',
      statusCode: 503,
    });

    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('preserves the individual HTTP timeout', async () => {
    const fetcher = vi.fn<typeof fetch>();

    fetcher.mockImplementation(
      (_input, options) =>
        new Promise<Response>((_resolve, reject) => {
          options?.signal?.addEventListener(
            'abort',
            () => {
              reject(new Error('HTTP request timed out'));
            },
            { once: true },
          );
        }),
    );

    const client = new CatalogClient(
      {
        baseUrl: 'https://taans.example/api/v1',
        timeoutMs: 20,
      },
      fetcher,
    );

    const controller = new AbortController();

    await expect(client.getCategories(controller.signal)).rejects.toMatchObject({
      code: 'CATALOG_SERVICE_TIMEOUT',
      statusCode: 504,
    });

    expect(controller.signal.aborted).toBe(false);
  });
});
