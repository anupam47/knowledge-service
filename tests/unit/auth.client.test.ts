import { describe, expect, it, vi } from 'vitest';

import { AuthClient } from '../../src/integrations/auth/auth.client.js';

const BASE_URL = 'http://localhost:3000/api/v1';

const TOKEN = 'header.payload.signature';

const validContext = {
  userId: '507f1f77bcf86cd799439011',
  sessionId: 'session-test-001',
  role: 'customer',
  permissions: ['read_products'],
  expiresAt: '2099-01-01T00:00:00.000Z',
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
    },
  });
}

function createClient(timeoutMs = 5000) {
  const fetcher = vi.fn<typeof fetch>();

  const client = new AuthClient(
    {
      baseUrl: BASE_URL,
      timeoutMs,
    },
    fetcher,
  );

  return {
    client,
    fetcher,
  };
}

describe('Taans authentication HTTP client', () => {
  it('returns verified authentication context', async () => {
    const { client, fetcher } = createClient();

    fetcher.mockResolvedValue(
      jsonResponse({
        success: true,
        data: validContext,
      }),
    );

    await expect(client.validateAccessToken(TOKEN)).resolves.toEqual(validContext);

    expect(fetcher).toHaveBeenCalledOnce();

    expect(fetcher).toHaveBeenCalledWith(
      `${BASE_URL}/auth/validate`,
      expect.objectContaining({
        method: 'POST',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${TOKEN}`,
        },
        redirect: 'manual',
        cache: 'no-store',
      }),
    );
  });

  it('normalizes trailing slashes in the base URL', async () => {
    const fetcher = vi.fn<typeof fetch>();

    const client = new AuthClient({ baseUrl: `${BASE_URL}///` }, fetcher);

    fetcher.mockResolvedValue(
      jsonResponse({
        success: true,
        data: validContext,
      }),
    );

    await client.validateAccessToken(TOKEN);

    expect(fetcher.mock.calls[0]?.[0]).toBe(`${BASE_URL}/auth/validate`);
  });

  it.each(['', ' ', 'Bearer token', 'token\r\nmalicious-header', 'token\n', 'x'.repeat(8193)])(
    'rejects an invalid token before HTTP communication',
    async (token) => {
      const { client, fetcher } = createClient();

      await expect(client.validateAccessToken(token)).rejects.toMatchObject({
        code: 'AUTH_INVALID_TOKEN',
        statusCode: 401,
      });

      expect(fetcher).not.toHaveBeenCalled();
    },
  );

  it('maps upstream unauthorized responses', async () => {
    const { client, fetcher } = createClient();

    fetcher.mockResolvedValue(
      jsonResponse(
        {
          success: false,
          code: 'AUTH_SESSION_REQUIRED',
          message: 'Sensitive upstream information',
        },
        401,
      ),
    );

    await expect(client.validateAccessToken(TOKEN)).rejects.toMatchObject({
      code: 'AUTH_INVALID_TOKEN',
      statusCode: 401,
      message: 'Invalid or missing access token',
    });
  });

  it('maps upstream forbidden responses', async () => {
    const { client, fetcher } = createClient();

    fetcher.mockResolvedValue(
      jsonResponse(
        {
          success: false,
          code: 'FORBIDDEN',
          message: 'Access denied by upstream',
        },
        403,
      ),
    );

    await expect(client.validateAccessToken(TOKEN)).rejects.toMatchObject({
      code: 'AUTH_FORBIDDEN',
      statusCode: 403,
    });
  });

  it('rejects an expired authentication session', async () => {
    const { client, fetcher } = createClient();

    fetcher.mockResolvedValue(
      jsonResponse({
        success: true,
        data: {
          ...validContext,
          expiresAt: '2000-01-01T00:00:00.000Z',
        },
      }),
    );

    await expect(client.validateAccessToken(TOKEN)).rejects.toMatchObject({
      code: 'AUTH_SESSION_EXPIRED',
      statusCode: 401,
    });
  });

  it('maps upstream rate limiting without retrying', async () => {
    const { client, fetcher } = createClient();

    fetcher.mockResolvedValue(new Response('Too many requests', { status: 429 }));

    await expect(client.validateAccessToken(TOKEN)).rejects.toMatchObject({
      code: 'AUTH_SERVICE_RATE_LIMITED',
      statusCode: 503,
    });

    expect(fetcher).toHaveBeenCalledOnce();
  });

  it.each([500, 502, 503, 504])('maps upstream server error %s', async (status) => {
    const { client, fetcher } = createClient();

    fetcher.mockResolvedValue(new Response('Private upstream error', { status }));

    await expect(client.validateAccessToken(TOKEN)).rejects.toMatchObject({
      code: 'AUTH_SERVICE_UNAVAILABLE',
      statusCode: 503,
    });
  });

  it('rejects an upstream redirect', async () => {
    const { client, fetcher } = createClient();

    fetcher.mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: {
          location: 'https://unapproved.example/auth',
        },
      }),
    );

    await expect(client.validateAccessToken(TOKEN)).rejects.toMatchObject({
      code: 'AUTH_UPSTREAM_INVALID_RESPONSE',
      statusCode: 502,
    });

    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('rejects a malformed successful response', async () => {
    const { client, fetcher } = createClient();

    fetcher.mockResolvedValue(
      jsonResponse({
        success: true,
        data: {
          userId: 'user-123',
        },
      }),
    );

    await expect(client.validateAccessToken(TOKEN)).rejects.toMatchObject({
      code: 'AUTH_UPSTREAM_INVALID_RESPONSE',
      statusCode: 502,
    });
  });

  it('rejects a success body paired with HTTP 401', async () => {
    const { client, fetcher } = createClient();

    fetcher.mockResolvedValue(
      jsonResponse(
        {
          success: true,
          data: validContext,
        },
        401,
      ),
    );

    await expect(client.validateAccessToken(TOKEN)).rejects.toMatchObject({
      code: 'AUTH_UPSTREAM_INVALID_RESPONSE',
      statusCode: 502,
    });
  });

  it('rejects an error body paired with HTTP 200', async () => {
    const { client, fetcher } = createClient();

    fetcher.mockResolvedValue(
      jsonResponse({
        success: false,
        code: 'INVALID',
        message: 'Unexpected error',
      }),
    );

    await expect(client.validateAccessToken(TOKEN)).rejects.toMatchObject({
      code: 'AUTH_UPSTREAM_INVALID_RESPONSE',
      statusCode: 502,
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

    await expect(client.validateAccessToken(TOKEN)).rejects.toMatchObject({
      code: 'AUTH_UPSTREAM_INVALID_RESPONSE',
      statusCode: 502,
    });
  });

  it('rejects oversized responses', async () => {
    const { client, fetcher } = createClient();

    fetcher.mockResolvedValue(
      jsonResponse({
        success: true,
        data: 'x'.repeat(128 * 1024),
      }),
    );

    await expect(client.validateAccessToken(TOKEN)).rejects.toMatchObject({
      code: 'AUTH_UPSTREAM_INVALID_RESPONSE',
      statusCode: 502,
    });
  });

  it('handles network failures without exposing their details', async () => {
    const { client, fetcher } = createClient();

    fetcher.mockRejectedValue(new Error('Internal host or credential information'));

    await expect(client.validateAccessToken(TOKEN)).rejects.toMatchObject({
      code: 'AUTH_SERVICE_UNAVAILABLE',
      statusCode: 503,
      message: 'Authentication service is temporarily unavailable',
    });
  });

  it('handles authentication request timeout', async () => {
    const { client, fetcher } = createClient(20);

    fetcher.mockImplementation(
      (_input, options) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = options?.signal;

          if (!signal) {
            reject(new Error('Missing abort signal'));
            return;
          }

          signal.addEventListener(
            'abort',
            () => {
              reject(new Error('Request aborted'));
            },
            { once: true },
          );
        }),
    );

    await expect(client.validateAccessToken(TOKEN)).rejects.toMatchObject({
      code: 'AUTH_SERVICE_TIMEOUT',
      statusCode: 504,
    });
  });

  it('handles timeout during response body reading', async () => {
    const { client, fetcher } = createClient(20);

    fetcher.mockImplementation((_input, options) => {
      const signal = options?.signal;

      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          signal?.addEventListener(
            'abort',
            () => {
              controller.error(new Error('Body reading aborted'));
            },
            { once: true },
          );
        },
      });

      return Promise.resolve(
        new Response(stream, {
          headers: {
            'content-type': 'application/json',
          },
        }),
      );
    });

    await expect(client.validateAccessToken(TOKEN)).rejects.toMatchObject({
      code: 'AUTH_SERVICE_TIMEOUT',
      statusCode: 504,
    });
  });

  it.each([0, -1, 1.5, NaN, Infinity, 30001])('rejects an invalid timeout: %s', (timeoutMs) => {
    expect(() => {
      new AuthClient({
        baseUrl: BASE_URL,
        timeoutMs,
      });
    }).toThrow(RangeError);
  });

  it.each([
    'not-a-url',
    'ftp://localhost',
    'http://user:password@localhost/api/v1',
    'http://localhost/api/v1?token=secret',
    'http://localhost/api/v1#fragment',
  ])('rejects an invalid service base URL', (baseUrl) => {
    expect(() => {
      new AuthClient({ baseUrl });
    }).toThrow('Invalid authentication service base URL');
  });
});
