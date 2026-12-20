import { describe, expect, it, vi } from 'vitest';

import { AuthClient } from '../../src/integrations/auth/auth.client.js';

function createClient(code: string) {
  const fetcher = vi.fn<typeof fetch>();

  fetcher.mockResolvedValue(
    new Response(
      JSON.stringify({
        success: false,
        code,
        message: 'Private upstream authentication details',
      }),
      {
        status: 401,
        headers: {
          'content-type': 'application/json',
        },
      },
    ),
  );

  return new AuthClient(
    {
      baseUrl: 'http://localhost:3000/api/v1',
    },
    fetcher,
  );
}

describe('Taans authentication error contract compatibility', () => {
  it('preserves an expired access token outcome', async () => {
    const client = createClient('AUTH_TOKEN_EXPIRED');

    await expect(client.validateAccessToken('test-token')).rejects.toMatchObject({
      code: 'AUTH_TOKEN_EXPIRED',
      statusCode: 401,
      message: 'Access token has expired',
    });
  });

  it('preserves an expired authentication session outcome', async () => {
    const client = createClient('AUTH_SESSION_EXPIRED');

    await expect(client.validateAccessToken('test-token')).rejects.toMatchObject({
      code: 'AUTH_SESSION_EXPIRED',
      statusCode: 401,
      message: 'Authentication session has expired',
    });
  });

  it.each([
    'AUTH_TOKEN_MISSING',
    'AUTH_TOKEN_INVALID',
    'AUTH_USER_NOT_FOUND',
    'AUTH_ACCOUNT_DELETED',
    'AUTH_ACCOUNT_INACTIVE',
    'AUTH_TOKEN_REVOKED',
    'AUTH_ROLE_UNAVAILABLE',
    'AUTH_SESSION_REQUIRED',
    'AUTH_SESSION_NOT_FOUND',
    'AUTH_SESSION_INVALID',
    'AUTH_SESSION_REVOKED',
    'AUTH_SESSION_VERSION_MISMATCH',
    'UNRECOGNIZED_AUTH_ERROR',
  ])('safely maps upstream authentication rejection %s', async (code) => {
    const client = createClient(code);

    await expect(client.validateAccessToken('test-token')).rejects.toMatchObject({
      code: 'AUTH_INVALID_TOKEN',
      statusCode: 401,
      message: 'Invalid or missing access token',
    });
  });

  it('rejects a malformed upstream unauthorized response', async () => {
    const fetcher = vi.fn<typeof fetch>();

    fetcher.mockResolvedValue(
      new Response(
        JSON.stringify({
          success: false,
        }),
        {
          status: 401,
          headers: {
            'content-type': 'application/json',
          },
        },
      ),
    );

    const client = new AuthClient(
      {
        baseUrl: 'http://localhost:3000/api/v1',
      },
      fetcher,
    );

    await expect(client.validateAccessToken('test-token')).rejects.toMatchObject({
      code: 'AUTH_UPSTREAM_INVALID_RESPONSE',
      statusCode: 502,
    });
  });
});
