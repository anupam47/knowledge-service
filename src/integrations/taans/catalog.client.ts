import { productListResponseSchema, categoryListResponseSchema } from './catalog.contract.js';

import { mapCatalogCategory, mapCatalogProduct } from './catalog.mapper.js';

import type { CatalogProductPageDto, CatalogCategoryListDto } from './catalog.types.js';

import { AppError } from '../../shared/errors/app-error.js';

import {
  discardResponseBody,
  HttpResponseError,
  readBoundedJson,
} from '../../shared/http/bounded-json.js';

import { parseRetryAfterMs } from '../../shared/http/retry-after.js';

export interface CatalogClientOptions {
  baseUrl: string;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_TIMEOUT_MS = 30_000;
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;
const MAX_PAGE_NUMBER = 10_000;

export class CatalogRateLimitError extends AppError {
  constructor(public readonly retryAfterMs: number | null) {
    super('CATALOG_RATE_LIMITED', 503, 'Catalogue service is temporarily rate limited');

    this.name = 'CatalogRateLimitError';
  }
}

function invalidCatalogResponse(): AppError {
  return new AppError('CATALOG_INVALID_RESPONSE', 502, 'Invalid response from catalogue service');
}

function catalogUnavailable(): AppError {
  return new AppError(
    'CATALOG_SERVICE_UNAVAILABLE',
    503,
    'Catalogue service is temporarily unavailable',
  );
}

function catalogTimeout(): AppError {
  return new AppError('CATALOG_SERVICE_TIMEOUT', 504, 'Catalogue service request timed out');
}

function requestAborted(callerSignal?: AbortSignal): AppError {
  if (callerSignal?.aborted) {
    return new AppError('CATALOG_REQUEST_CANCELLED', 503, 'Catalogue request was cancelled');
  }

  return catalogTimeout();
}

function normalizeBaseUrl(baseUrl: string): URL {
  let url: URL;

  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error('Invalid catalogue service base URL');
  }

  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error('Invalid catalogue service base URL');
  }

  url.pathname = `${url.pathname.replace(/\/+$/u, '')}/`;

  return url;
}

function validatePagination(page: number, limit: number): void {
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    page > MAX_PAGE_NUMBER ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > MAX_PAGE_SIZE
  ) {
    throw new AppError('CATALOG_INVALID_PAGINATION', 400, 'Invalid catalogue pagination');
  }
}

export class CatalogClient {
  private readonly baseUrl: URL;

  private readonly timeoutMs: number;

  constructor(
    options: CatalogClientOptions,
    private readonly fetcher: typeof fetch = fetch,
  ) {
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

    if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > MAX_TIMEOUT_MS) {
      throw new RangeError('Invalid catalogue request timeout');
    }

    this.baseUrl = normalizeBaseUrl(options.baseUrl);
    this.timeoutMs = timeoutMs;
  }

  async getProductsPage(
    page = 1,
    limit = DEFAULT_PAGE_SIZE,
    callerSignal?: AbortSignal,
  ): Promise<CatalogProductPageDto> {
    validatePagination(page, limit);

    const url = new URL('products', this.baseUrl);

    url.searchParams.set('page', String(page));
    url.searchParams.set('limit', String(limit));

    const body = await this.requestJson(url, callerSignal);

    const parsed = productListResponseSchema.safeParse(body);

    if (!parsed.success) {
      throw invalidCatalogResponse();
    }

    const response = parsed.data;

    const expectedTotalPages = Math.ceil(response.totalproduct / limit);

    const expectedCount = Math.min(limit, Math.max(0, response.totalproduct - (page - 1) * limit));

    if (
      response.page !== page ||
      response.totalpage !== expectedTotalPages ||
      response.count !== expectedCount
    ) {
      throw invalidCatalogResponse();
    }

    return {
      page: response.page,
      pageSize: limit,
      totalProducts: response.totalproduct,
      totalPages: response.totalpage,
      count: response.count,
      items: response.data.map(mapCatalogProduct),
    };
  }

  async getCategories(callerSignal?: AbortSignal): Promise<CatalogCategoryListDto> {
    const url = new URL('categories', this.baseUrl);

    const body = await this.requestJson(url, callerSignal);

    const parsed = categoryListResponseSchema.safeParse(body);

    if (!parsed.success) {
      throw invalidCatalogResponse();
    }

    return {
      count: parsed.data.count,
      items: parsed.data.data.map(mapCatalogCategory),
    };
  }

  private async requestJson(url: URL, callerSignal?: AbortSignal): Promise<unknown> {
    const timeoutSignal = AbortSignal.timeout(this.timeoutMs);

    const signal = callerSignal ? AbortSignal.any([callerSignal, timeoutSignal]) : timeoutSignal;

    if (signal.aborted) {
      throw requestAborted(callerSignal);
    }

    try {
      const response = await this.fetcher(url.toString(), {
        method: 'GET',
        headers: {
          Accept: 'application/json',
        },
        cache: 'no-store',
        redirect: 'manual',
        signal,
      });

      if (signal.aborted) {
        discardResponseBody(response);
        throw requestAborted(callerSignal);
      }

      if (response.status === 429) {
        const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'));

        discardResponseBody(response);

        throw new CatalogRateLimitError(retryAfterMs);
      }

      if (response.status >= 500) {
        discardResponseBody(response);
        throw catalogUnavailable();
      }

      if (response.status === 401 || response.status === 403) {
        discardResponseBody(response);

        throw new AppError(
          'CATALOG_ACCESS_DENIED',
          502,
          'Catalogue service rejected public access',
        );
      }

      if (response.status !== 200) {
        discardResponseBody(response);
        throw invalidCatalogResponse();
      }

      const body = await readBoundedJson(response, MAX_RESPONSE_BYTES);

      if (signal.aborted) {
        throw requestAborted(callerSignal);
      }

      return body;
    } catch (error: unknown) {
      if (error instanceof AppError) {
        throw error;
      }

      if (signal.aborted) {
        throw requestAborted(callerSignal);
      }

      if (error instanceof HttpResponseError) {
        throw invalidCatalogResponse();
      }

      throw catalogUnavailable();
    }
  }
}
