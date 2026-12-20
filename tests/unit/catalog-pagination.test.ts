import { describe, expect, it, vi } from 'vitest';

import { catalogProductSchema } from '../../src/integrations/taans/catalog.contract.js';

import { mapCatalogProduct } from '../../src/integrations/taans/catalog.mapper.js';

import { CatalogRateLimitError } from '../../src/integrations/taans/catalog.client.js';

import {
  CatalogPaginationCoordinator,
  type CatalogPageReader,
} from '../../src/integrations/taans/catalog-pagination.js';

import type {
  CatalogProductDto,
  CatalogProductPageDto,
} from '../../src/integrations/taans/catalog.types.js';

function makeProduct(id: number): CatalogProductDto {
  return mapCatalogProduct(
    catalogProductSchema.parse({
      _id: id.toString(16).padStart(24, '0'),
      name: `Product ${id}`,
      slug: `product-${id}`,
      category: '507f1f77bcf86cd799439011',
      price: 100,
      currency: 'INR',
      isActive: true,
      isDeleted: false,
      updatedAt: '2026-01-01T00:00:00.000Z',
    }),
  );
}

function makePage(
  page: number,
  pageSize: number,
  totalProducts: number,
  items: CatalogProductDto[],
): CatalogProductPageDto {
  return {
    page,
    pageSize,
    totalProducts,
    totalPages: Math.ceil(totalProducts / pageSize),
    count: items.length,
    items,
  };
}

function createReader() {
  return {
    getProductsPage: vi.fn<CatalogPageReader['getProductsPage']>(),
  };
}

describe('Catalogue pagination coordinator', () => {
  it('retrieves all pages sequentially', async () => {
    const reader = createReader();

    reader.getProductsPage
      .mockResolvedValueOnce(makePage(1, 2, 5, [makeProduct(1), makeProduct(2)]))
      .mockResolvedValueOnce(makePage(2, 2, 5, [makeProduct(3), makeProduct(4)]))
      .mockResolvedValueOnce(makePage(3, 2, 5, [makeProduct(5)]));

    const coordinator = new CatalogPaginationCoordinator(reader, { pageSize: 2 });

    const result = await coordinator.scanProducts();

    expect(result.complete).toBe(true);
    expect(result.totalProducts).toBe(5);
    expect(result.pagesFetched).toBe(3);
    expect(result.items).toHaveLength(5);

    expect(reader.getProductsPage.mock.calls.map(([page, limit]) => [page, limit])).toEqual([
      [1, 2],
      [2, 2],
      [3, 2],
    ]);
  });

  it('handles an empty catalogue', async () => {
    const reader = createReader();

    reader.getProductsPage.mockResolvedValue(makePage(1, 20, 0, []));

    const coordinator = new CatalogPaginationCoordinator(reader);

    await expect(coordinator.scanProducts()).resolves.toEqual({
      complete: true,
      totalProducts: 0,
      pagesFetched: 1,
      items: [],
    });
  });

  it('handles a single complete page', async () => {
    const reader = createReader();

    reader.getProductsPage.mockResolvedValue(makePage(1, 20, 1, [makeProduct(1)]));

    const coordinator = new CatalogPaginationCoordinator(reader);

    const result = await coordinator.scanProducts();

    expect(result.complete).toBe(true);
    expect(result.items).toHaveLength(1);
    expect(reader.getProductsPage).toHaveBeenCalledOnce();
  });

  it('rejects a scan exceeding the maximum page count', async () => {
    const reader = createReader();

    reader.getProductsPage.mockResolvedValue(makePage(1, 2, 5, [makeProduct(1), makeProduct(2)]));

    const coordinator = new CatalogPaginationCoordinator(reader, {
      pageSize: 2,
      maxPages: 2,
    });

    await expect(coordinator.scanProducts()).rejects.toMatchObject({
      code: 'CATALOG_SCAN_LIMIT_EXCEEDED',
      statusCode: 503,
    });

    expect(reader.getProductsPage).toHaveBeenCalledOnce();
  });

  it('rejects a scan exceeding the maximum product count', async () => {
    const reader = createReader();

    reader.getProductsPage.mockResolvedValue(makePage(1, 2, 5, [makeProduct(1), makeProduct(2)]));

    const coordinator = new CatalogPaginationCoordinator(reader, {
      pageSize: 2,
      maxProducts: 4,
    });

    await expect(coordinator.scanProducts()).rejects.toMatchObject({
      code: 'CATALOG_SCAN_LIMIT_EXCEEDED',
    });
  });

  it('rejects duplicate products across different pages', async () => {
    const reader = createReader();

    reader.getProductsPage
      .mockResolvedValueOnce(makePage(1, 1, 2, [makeProduct(1)]))
      .mockResolvedValueOnce(makePage(2, 1, 2, [makeProduct(1)]));

    const coordinator = new CatalogPaginationCoordinator(reader, { pageSize: 1 });

    await expect(coordinator.scanProducts()).rejects.toMatchObject({
      code: 'CATALOG_SCAN_INCONSISTENT',
    });
  });

  it('rejects changed catalogue totals during a scan', async () => {
    const reader = createReader();

    reader.getProductsPage
      .mockResolvedValueOnce(makePage(1, 1, 2, [makeProduct(1)]))
      .mockResolvedValueOnce(makePage(2, 1, 3, [makeProduct(2)]));

    const coordinator = new CatalogPaginationCoordinator(reader, { pageSize: 1 });

    await expect(coordinator.scanProducts()).rejects.toMatchObject({
      code: 'CATALOG_SCAN_INCONSISTENT',
    });
  });

  it('rejects an unexpected page number', async () => {
    const reader = createReader();

    reader.getProductsPage.mockResolvedValue(makePage(2, 20, 1, [makeProduct(1)]));

    const coordinator = new CatalogPaginationCoordinator(reader);

    await expect(coordinator.scanProducts()).rejects.toMatchObject({
      code: 'CATALOG_SCAN_INCONSISTENT',
    });
  });

  it('rejects incomplete page data', async () => {
    const reader = createReader();

    reader.getProductsPage.mockResolvedValue(makePage(1, 2, 2, [makeProduct(1)]));

    const coordinator = new CatalogPaginationCoordinator(reader, { pageSize: 2 });

    await expect(coordinator.scanProducts()).rejects.toMatchObject({
      code: 'CATALOG_SCAN_INCONSISTENT',
    });
  });

  it('rejects a scan exceeding its retained payload limit', async () => {
    const reader = createReader();

    reader.getProductsPage.mockResolvedValue(makePage(1, 20, 1, [makeProduct(1)]));

    const coordinator = new CatalogPaginationCoordinator(reader, { maxSnapshotBytes: 1 });

    await expect(coordinator.scanProducts()).rejects.toMatchObject({
      code: 'CATALOG_SCAN_LIMIT_EXCEEDED',
    });
  });

  it('preserves rate-limit metadata after a partial scan', async () => {
    const reader = createReader();

    const rateLimit = new CatalogRateLimitError(30_000);

    reader.getProductsPage
      .mockResolvedValueOnce(makePage(1, 1, 2, [makeProduct(1)]))
      .mockRejectedValueOnce(rateLimit);

    const coordinator = new CatalogPaginationCoordinator(reader, { pageSize: 1 });

    await expect(coordinator.scanProducts()).rejects.toBe(rateLimit);

    expect(reader.getProductsPage).toHaveBeenCalledTimes(2);
  });

  it('does not return partial results after a network failure', async () => {
    const reader = createReader();

    const failure = new Error('Network failed');

    reader.getProductsPage
      .mockResolvedValueOnce(makePage(1, 1, 2, [makeProduct(1)]))
      .mockRejectedValueOnce(failure);

    const coordinator = new CatalogPaginationCoordinator(reader, { pageSize: 1 });

    await expect(coordinator.scanProducts()).rejects.toBe(failure);
  });

  it('cancels an operation when the scan deadline expires', async () => {
    const reader = createReader();

    reader.getProductsPage.mockImplementation(
      (_page, _limit, signal) =>
        new Promise<CatalogProductPageDto>((_resolve, reject) => {
          signal?.addEventListener(
            'abort',
            () => {
              reject(new Error('Scan cancelled'));
            },
            { once: true },
          );
        }),
    );

    const coordinator = new CatalogPaginationCoordinator(reader, { maxDurationMs: 20 });

    await expect(coordinator.scanProducts()).rejects.toMatchObject({
      code: 'CATALOG_SCAN_TIMEOUT',
      statusCode: 504,
    });
  });

  it.each([
    { pageSize: 0 },
    { pageSize: 101 },
    { maxPages: 0 },
    { maxPages: 1001 },
    { maxProducts: 0 },
    { maxProducts: 10001 },
    { maxDurationMs: 0 },
    { maxDurationMs: 300001 },
    { maxSnapshotBytes: 0 },
    { maxSnapshotBytes: 64 * 1024 * 1024 + 1 },
  ])('rejects invalid scan configuration', (options) => {
    expect(() => new CatalogPaginationCoordinator(createReader(), options)).toThrow(RangeError);
  });
});
