import { describe, expect, it } from 'vitest';

import type { AuthContext } from '../../src/integrations/auth/auth.contract.js';

import { requireAuthContext } from '../../src/shared/authorization/auth-context.js';

import { createRequiredNames } from '../../src/shared/authorization/authorization-policy.js';

import { requireResourceOwner } from '../../src/shared/authorization/resource-ownership.js';

const context: AuthContext = {
  userId: 'user-001',
  sessionId: 'session-001',
  role: 'customer',
  permissions: [],
  expiresAt: '2099-01-01T00:00:00.000Z',
};

describe('Verified authentication context', () => {
  it('returns the verified authentication context', () => {
    expect(requireAuthContext({ authContext: context })).toEqual(context);
  });

  it('rejects a missing authentication context', () => {
    expect(() => requireAuthContext({})).toThrow('Authentication is required');
  });

  it.each(['2000-01-01T00:00:00.000Z', 'invalid-date'])(
    'rejects an invalid or expired session: %s',
    (expiresAt) => {
      expect(() =>
        requireAuthContext({
          authContext: {
            ...context,
            expiresAt,
          },
        }),
      ).toThrow('Authentication session has expired');
    },
  );
});

describe('Authorization policy configuration', () => {
  it('creates a valid policy', () => {
    expect(createRequiredNames(['admin', 'superadmin'])).toEqual(new Set(['admin', 'superadmin']));
  });

  it('deduplicates policy names', () => {
    expect(createRequiredNames(['admin', 'admin'])).toEqual(new Set(['admin']));
  });

  it.each([
    { names: [] },
    { names: [''] },
    { names: [' '] },
    { names: [' admin'] },
    { names: ['admin '] },
    { names: ['x'.repeat(129)] },
  ])('rejects an invalid policy configuration', ({ names }) => {
    expect(() => createRequiredNames(names)).toThrow('Invalid authorization policy');
  });
});

describe('Resource ownership authorization', () => {
  it('allows the verified resource owner', () => {
    expect(requireResourceOwner({ authContext: context }, 'user-001')).toEqual(context);
  });

  it('rejects another user', () => {
    expect(() => requireResourceOwner({ authContext: context }, 'user-002')).toThrow(
      'Resource not found',
    );
  });

  it('rejects a missing authentication context', () => {
    expect(() => requireResourceOwner({}, 'user-001')).toThrow('Authentication is required');
  });

  it('does not provide an implicit superadmin ownership bypass', () => {
    expect(() =>
      requireResourceOwner(
        {
          authContext: {
            ...context,
            role: 'superadmin',
          },
        },
        'user-002',
      ),
    ).toThrow('Resource not found');
  });

  it('rejects an expired owner session', () => {
    expect(() =>
      requireResourceOwner(
        {
          authContext: {
            ...context,
            expiresAt: '2000-01-01T00:00:00.000Z',
          },
        },
        'user-001',
      ),
    ).toThrow('Authentication session has expired');
  });
});
