import { describe, expect, it, vi } from 'vitest';

import { AuthClient } from '../../src/integrations/auth/auth.client.js';

const validContext = {
  userId: 'user-001',
  sessionId: 'session-001',
  role: 'customer',
  permissions: [],
  expiresAt: '2099-01-01T00:00:00.000Z',
};

function successfulResponse(): Response {
  return new Response(
    JSON.stringify({
      success: true,
      data: validContext,
    }),
    {
      headers: {
        'content-type': 'application/json',
      },
    },
  );
}

function createPendingResponse() {
  let complete = (_response: Response): void => {
    throw new Error('Pending response is not initialized');
  };

  const promise = new Promise<Response>((resolve) => {
    complete = resolve;
  });

  return {
    promise,
    complete,
  };
}

describe('Authentication HTTP client admission', () => {
  it('limits actual concurrent upstream requests', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const pending = createPendingResponse();

    fetcher.mockReturnValueOnce(pending.promise);

    const client = new AuthClient(
      {
        baseUrl: 'http://localhost:3000/api/v1',
        maxInFlight: 1,
      },
      fetcher,
    );

    const first = client.validateAccessToken('first-token');

    try {
      await expect(client.validateAccessToken('second-token')).rejects.toMatchObject({
        code: 'AUTH_SERVICE_BUSY',
        statusCode: 503,
      });

      expect(fetcher).toHaveBeenCalledOnce();
    } finally {
      pending.complete(successfulResponse());
      await first;
    }

    fetcher.mockResolvedValueOnce(successfulResponse());

    await expect(client.validateAccessToken('third-token')).resolves.toEqual(validContext);

    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('releases admission capacity after an upstream failure', async () => {
    const fetcher = vi.fn<typeof fetch>();

    fetcher
      .mockRejectedValueOnce(new Error('Network unavailable'))
      .mockResolvedValueOnce(successfulResponse());

    const client = new AuthClient(
      {
        baseUrl: 'http://localhost:3000/api/v1',
        maxInFlight: 1,
      },
      fetcher,
    );

    await expect(client.validateAccessToken('first-token')).rejects.toMatchObject({
      code: 'AUTH_SERVICE_UNAVAILABLE',
      statusCode: 503,
    });

    await expect(client.validateAccessToken('second-token')).resolves.toEqual(validContext);
  });

  it('validates malformed tokens before admission', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const pending = createPendingResponse();

    fetcher.mockReturnValueOnce(pending.promise);

    const client = new AuthClient(
      {
        baseUrl: 'http://localhost:3000/api/v1',
        maxInFlight: 1,
      },
      fetcher,
    );

    const first = client.validateAccessToken('valid-token');

    try {
      await expect(client.validateAccessToken('')).rejects.toMatchObject({
        code: 'AUTH_INVALID_TOKEN',
        statusCode: 401,
      });

      expect(fetcher).toHaveBeenCalledOnce();
    } finally {
      pending.complete(successfulResponse());
      await first;
    }
  });
});
