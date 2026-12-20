import { describe, expect, it } from 'vitest';

import {
  authContextSchema,
  authValidationErrorSchema,
  authValidationResponseSchema,
  authValidationSuccessSchema,
} from '../../src/integrations/auth/auth.contract.js';

const validContext = {
  userId: '507f1f77bcf86cd799439011',
  sessionId: 'session-test-001',
  role: 'customer',
  permissions: ['read_products', 'read_categories'],
  expiresAt: '2030-01-01T00:00:00.000Z',
};

describe('Taans authentication response contract', () => {
  it('accepts a valid authentication context', () => {
    expect(authContextSchema.parse(validContext)).toEqual(validContext);
  });

  it('accepts a valid success response', () => {
    const response = {
      success: true,
      data: validContext,
    };

    expect(authValidationSuccessSchema.parse(response)).toEqual(response);
  });

  it('accepts an empty permissions array', () => {
    expect(
      authContextSchema.safeParse({
        ...validContext,
        permissions: [],
      }).success,
    ).toBe(true);
  });

  it('preserves identity values without normalization', () => {
    const context = authContextSchema.parse({
      ...validContext,
      userId: 'USER-123',
      sessionId: 'SESSION-123',
    });

    expect(context.userId).toBe('USER-123');
    expect(context.sessionId).toBe('SESSION-123');
  });

  it('removes unknown properties from verified context', () => {
    const context = authContextSchema.parse({
      ...validContext,
      password: 'unexpected-field',
      refreshToken: 'unexpected-field',
    });

    expect(context).toEqual(validContext);
    expect(context).not.toHaveProperty('password');
    expect(context).not.toHaveProperty('refreshToken');
  });

  it.each([
    { label: 'missing user ID', value: { userId: undefined } },
    { label: 'empty user ID', value: { userId: '' } },
    { label: 'numeric user ID', value: { userId: 123 } },
    { label: 'oversized user ID', value: { userId: 'x'.repeat(129) } },
    { label: 'untrimmed user ID', value: { userId: ' user ' } },
    { label: 'missing session ID', value: { sessionId: undefined } },
    { label: 'empty session ID', value: { sessionId: '' } },
    { label: 'null session ID', value: { sessionId: null } },
    { label: 'oversized session ID', value: { sessionId: 'x'.repeat(129) } },
    { label: 'untrimmed session ID', value: { sessionId: ' session ' } },
    { label: 'missing role', value: { role: undefined } },
    { label: 'blank role', value: { role: ' ' } },
    { label: 'untrimmed role', value: { role: ' admin ' } },
    { label: 'oversized role', value: { role: 'x'.repeat(129) } },
    { label: 'missing permissions', value: { permissions: undefined } },
    { label: 'invalid permissions', value: { permissions: 'admin' } },
    { label: 'empty permission', value: { permissions: [''] } },
    { label: 'untrimmed permission', value: { permissions: [' read '] } },
    { label: 'numeric permission', value: { permissions: [123] } },
    {
      label: 'oversized permission',
      value: { permissions: ['x'.repeat(129)] },
    },
    {
      label: 'too many permissions',
      value: { permissions: Array.from({ length: 513 }, () => 'read') },
    },
    { label: 'missing expiry', value: { expiresAt: undefined } },
    { label: 'invalid expiry', value: { expiresAt: 'not-a-date' } },
    { label: 'numeric expiry', value: { expiresAt: 123456 } },
    { label: 'date without timezone', value: { expiresAt: '2030-01-01' } },
  ])('rejects $label', ({ value }) => {
    expect(
      authContextSchema.safeParse({
        ...validContext,
        ...value,
      }).success,
    ).toBe(false);
  });

  it('accepts a valid error response', () => {
    const response = {
      success: false,
      code: 'AUTH_SESSION_REQUIRED',
      message: 'A session-aware access token is required',
    };

    expect(authValidationErrorSchema.parse(response)).toEqual(response);
  });

  it.each([
    { success: false },
    { success: false, code: '', message: 'Invalid request' },
    { success: false, code: 'INVALID', message: '' },
    { success: false, code: 'x'.repeat(129), message: 'Invalid request' },
    { success: false, code: 'INVALID', message: 'x'.repeat(1025) },
  ])('rejects a malformed error response', (response) => {
    expect(authValidationErrorSchema.safeParse(response).success).toBe(false);
  });

  it('distinguishes success and error responses', () => {
    const success = authValidationResponseSchema.parse({
      success: true,
      data: validContext,
    });

    const failure = authValidationResponseSchema.parse({
      success: false,
      code: 'AUTH_RATE_LIMITED',
      message: 'Too many authentication validation attempts',
    });

    expect(success.success).toBe(true);
    expect(failure.success).toBe(false);
  });

  it('rejects a successful response without authentication context', () => {
    expect(
      authValidationResponseSchema.safeParse({
        success: true,
      }).success,
    ).toBe(false);
  });

  it('rejects an invalid response discriminator', () => {
    expect(
      authValidationResponseSchema.safeParse({
        success: 'true',
        data: validContext,
      }).success,
    ).toBe(false);
  });
});
