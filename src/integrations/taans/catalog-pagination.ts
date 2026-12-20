import { AppError } from '../../shared/errors/app-error.js';

import type { CatalogProductDto, CatalogProductPageDto } from './catalog.types.js';

export interface CatalogPageReader {
  getProductsPage(
    page: number,
    limit: number,
    signal?: AbortSignal,
  ): Promise<CatalogProductPageDto>;
}

export interface CatalogScanOptions {
  pageSize?: number;
  maxPages?: number;
  maxProducts?: number;
  maxDurationMs?: number;
  maxSnapshotBytes?: number;
}

export interface CatalogScanResult {
  complete: true;
  totalProducts: number;
  pagesFetched: number;
  items: CatalogProductDto[];
}

const DEFAULT_PAGE_SIZE = 20;
const DEFAULT_MAX_PAGES = 100;
const DEFAULT_MAX_PRODUCTS = 2000;
const DEFAULT_MAX_DURATION_MS = 120_000;
const DEFAULT_MAX_SNAPSHOT_BYTES = 16 * 1024 * 1024;

function validateLimit(value: number, maximum: number): number {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) {
    throw new RangeError('Invalid catalogue scan configuration');
  }

  return value;
}

function scanLimitExceeded(): AppError {
  return new AppError(
    'CATALOG_SCAN_LIMIT_EXCEEDED',
    503,
    'Catalogue scan exceeded configured limits',
  );
}

function inconsistentScan(): AppError {
  return new AppError(
    'CATALOG_SCAN_INCONSISTENT',
    502,
    'Catalogue changed or returned inconsistent pagination',
  );
}

function scanTimeout(): AppError {
  return new AppError('CATALOG_SCAN_TIMEOUT', 504, 'Catalogue scan exceeded its deadline');
}

export class CatalogPaginationCoordinator {
  private readonly pageSize: number;

  private readonly maxPages: number;

  private readonly maxProducts: number;

  private readonly maxDurationMs: number;

  private readonly maxSnapshotBytes: number;

  constructor(
    private readonly client: CatalogPageReader,
    options: CatalogScanOptions = {},
  ) {
    this.pageSize = validateLimit(options.pageSize ?? DEFAULT_PAGE_SIZE, 100);

    this.maxPages = validateLimit(options.maxPages ?? DEFAULT_MAX_PAGES, 1000);

    this.maxProducts = validateLimit(options.maxProducts ?? DEFAULT_MAX_PRODUCTS, 10_000);

    this.maxDurationMs = validateLimit(options.maxDurationMs ?? DEFAULT_MAX_DURATION_MS, 300_000);

    this.maxSnapshotBytes = validateLimit(
      options.maxSnapshotBytes ?? DEFAULT_MAX_SNAPSHOT_BYTES,
      64 * 1024 * 1024,
    );
  }

  async scanProducts(): Promise<CatalogScanResult> {
    const signal = AbortSignal.timeout(this.maxDurationMs);

    const seenIds = new Set<string>();

    const items: CatalogProductDto[] = [];

    let expectedTotalProducts: number | null = null;
    let expectedTotalPages: number | null = null;
    let retainedBytes = 0;

    for (let page = 1; page <= this.maxPages; page += 1) {
      if (signal.aborted) {
        throw scanTimeout();
      }

      let response: CatalogProductPageDto;

      try {
        response = await this.client.getProductsPage(page, this.pageSize, signal);
      } catch (error: unknown) {
        if (signal.aborted) {
          throw scanTimeout();
        }

        throw error;
      }

      if (signal.aborted) {
        throw scanTimeout();
      }

      if (
        response.page !== page ||
        response.pageSize !== this.pageSize ||
        response.count !== response.items.length ||
        response.totalPages !== Math.ceil(response.totalProducts / this.pageSize)
      ) {
        throw inconsistentScan();
      }

      if (expectedTotalProducts === null) {
        expectedTotalProducts = response.totalProducts;
        expectedTotalPages = response.totalPages;

        if (expectedTotalProducts > this.maxProducts || expectedTotalPages > this.maxPages) {
          throw scanLimitExceeded();
        }
      } else if (
        response.totalProducts !== expectedTotalProducts ||
        response.totalPages !== expectedTotalPages
      ) {
        throw inconsistentScan();
      }

      const expectedCount = Math.min(
        this.pageSize,
        Math.max(0, expectedTotalProducts - (page - 1) * this.pageSize),
      );

      if (response.count !== expectedCount) {
        throw inconsistentScan();
      }

      for (const product of response.items) {
        if (seenIds.has(product.externalId)) {
          throw inconsistentScan();
        }

        retainedBytes += Buffer.byteLength(JSON.stringify(product), 'utf8');

        if (items.length >= this.maxProducts || retainedBytes > this.maxSnapshotBytes) {
          throw scanLimitExceeded();
        }

        seenIds.add(product.externalId);
        items.push(product);
      }

      if (signal.aborted) {
        throw scanTimeout();
      }

      if (expectedTotalPages !== null && page >= expectedTotalPages) {
        if (items.length !== expectedTotalProducts) {
          throw inconsistentScan();
        }

        return {
          complete: true,
          totalProducts: expectedTotalProducts,
          pagesFetched: page,
          items,
        };
      }
    }

    throw scanLimitExceeded();
  }
}
