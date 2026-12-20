import { describe, expect, it } from 'vitest';

import {
  isValidAccessToken,
  parseBearerAuthorization,
} from '../../src/integrations/auth/auth-token.js';

describe('Bearer access token validation', () => {
  it.each([
    'header.payload.signature',
    'opaque-token_123',
    'abc~def',
    'abc+def/ghi==',
    'x'.repeat(8192),
  ])('accepts supported token syntax', (token) => {
    expect(isValidAccessToken(token)).toBe(true);
  });

  it.each([
    '',
    ' ',
    'Bearer token',
    'token\n',
    'token\r\nheader',
    'token,other',
    'token\tother',
    'abc=def',
    'x'.repeat(8193),
  ])('rejects invalid token syntax', (token) => {
    expect(isValidAccessToken(token)).toBe(false);
  });

  it.each(['Bearer test-token', 'bearer test-token', 'BEARER test-token', 'Bearer  test-token'])(
    'extracts a valid Bearer token',
    (header) => {
      expect(parseBearerAuthorization(header)).toBe('test-token');
    },
  );

  it.each([
    '',
    'Bearer',
    'Bearer ',
    'Basic test-token',
    'Bearer test-token ',
    'Bearer token1, Bearer token2',
    'Bearer token\n',
    'Bearer token\r\nheader',
    'Bearer\ttoken',
    'Bearer token1 token2',
  ])('rejects malformed Authorization headers', (header) => {
    expect(parseBearerAuthorization(header)).toBeNull();
  });
});
