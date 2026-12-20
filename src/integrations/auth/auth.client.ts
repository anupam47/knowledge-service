import { AppError } from '../../shared/errors/app-error.js';
import { isValidAccessToken } from './auth-token.js';
import { AuthAdmission } from './auth-admission.js';

import {
  discardResponseBody,
  HttpResponseError,
  readBoundedJson,
} from '../../shared/http/bounded-json.js';

import { authValidationResponseSchema, type AuthContext } from './auth.contract.js';

export interface AuthClientOptions {
  baseUrl: string;
  timeoutMs?: number;
  maxInFlight?: number;
}

const DEFAULT_TIMEOUT_MS = 5000;
const DEFAULT_MAX_IN_FLIGHT = 16;
const MAX_TIMEOUT_MS = 30_000;
const MAX_RESPONSE_BYTES = 128 * 1024;

function buildAuthEndpoint(baseUrl: string): string {
  let url: URL;

  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error('Invalid authentication service base URL');
  }

  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error('Invalid authentication service base URL');
  }

  url.pathname = `${url.pathname.replace(/\/+$/u, '')}/auth/validate`;

  return url.toString();
}

function invalidToken(): AppError {
  return new AppError('AUTH_INVALID_TOKEN', 401, 'Invalid or missing access token');
}

function authenticationUnavailable(): AppError {
  return new AppError(
    'AUTH_SERVICE_UNAVAILABLE',
    503,
    'Authentication service is temporarily unavailable',
  );
}

function authenticationTimeout(): AppError {
  return new AppError('AUTH_SERVICE_TIMEOUT', 504, 'Authentication service request timed out');
}

function invalidUpstreamResponse(): AppError {
  return new AppError(
    'AUTH_UPSTREAM_INVALID_RESPONSE',
    502,
    'Invalid response from authentication service',
  );
}

export class AuthClient {
  private readonly endpoint: string;

  private readonly timeoutMs: number;

  private readonly admission: AuthAdmission;

  constructor(
    options: AuthClientOptions,
    private readonly fetcher: typeof fetch = fetch,
  ) {
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

    if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > MAX_TIMEOUT_MS) {
      throw new RangeError('Invalid authentication request timeout');
    }

    this.endpoint = buildAuthEndpoint(options.baseUrl);
    this.timeoutMs = timeoutMs;
    this.admission = new AuthAdmission(options.maxInFlight ?? DEFAULT_MAX_IN_FLIGHT);
  }

  async validateAccessToken(accessToken: string): Promise<AuthContext> {
    if (!isValidAccessToken(accessToken)) {
      throw invalidToken();
    }

    return this.admission.run(() => this.requestValidation(accessToken));
  }

  private async requestValidation(accessToken: string): Promise<AuthContext> {
    const signal = AbortSignal.timeout(this.timeoutMs);

    try {
      const response = await this.fetcher(this.endpoint, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        redirect: 'manual',
        cache: 'no-store',
        signal,
      });

      if (signal.aborted) {
        discardResponseBody(response);
        throw authenticationTimeout();
      }

      if (response.status === 429) {
        discardResponseBody(response);

        throw new AppError(
          'AUTH_SERVICE_RATE_LIMITED',
          503,
          'Authentication service is temporarily rate limited',
        );
      }

      if (response.status >= 500) {
        discardResponseBody(response);
        throw authenticationUnavailable();
      }

      if (response.status !== 200 && response.status !== 401 && response.status !== 403) {
        discardResponseBody(response);
        throw invalidUpstreamResponse();
      }

      const body = await readBoundedJson(response, MAX_RESPONSE_BYTES);

      if (signal.aborted) {
        throw authenticationTimeout();
      }

      const parsed = authValidationResponseSchema.safeParse(body);

      if (!parsed.success) {
        throw invalidUpstreamResponse();
      }

      if (response.status === 200 && parsed.data.success) {
        const context = parsed.data.data;
        const expiresAt = Date.parse(context.expiresAt);

        if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
          throw new AppError('AUTH_SESSION_EXPIRED', 401, 'Authentication session has expired');
        }

        return context;
      }

      if (response.status === 401 && !parsed.data.success) {
        if (parsed.data.code === 'AUTH_TOKEN_EXPIRED') {
          throw new AppError('AUTH_TOKEN_EXPIRED', 401, 'Access token has expired');
        }

        if (parsed.data.code === 'AUTH_SESSION_EXPIRED') {
          throw new AppError('AUTH_SESSION_EXPIRED', 401, 'Authentication session has expired');
        }

        throw invalidToken();
      }

      if (response.status === 403 && !parsed.data.success) {
        throw new AppError('AUTH_FORBIDDEN', 403, 'Access denied');
      }

      throw invalidUpstreamResponse();
    } catch (error: unknown) {
      if (error instanceof AppError) {
        throw error;
      }

      if (signal.aborted) {
        throw authenticationTimeout();
      }

      if (error instanceof HttpResponseError) {
        throw invalidUpstreamResponse();
      }

      throw authenticationUnavailable();
    }
  }
}
