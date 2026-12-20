import { describe, expect, it } from 'vitest';
import { EnvironmentError, parseEnv } from '../../src/config/env.js';

describe('environment configuration', () => {
  it('applies safe local defaults', () => {
    expect(parseEnv({})).toEqual({
      NODE_ENV: 'development',
      SERVICE_NAME: 'knowledge-service',
      HOST: '127.0.0.1',
      PORT: 5002,
      LOG_LEVEL: 'info',
      CLIENT_ORIGIN: 'http://localhost:8379',
      AUTH_SERVICE_BASE_URL: 'http://localhost:3000/api/v1',
      AUTH_SERVICE_TIMEOUT_MS: 5000,
      AUTH_SERVICE_MAX_IN_FLIGHT: 16,
      TAANS_CATALOG_BASE_URL: 'http://localhost:3000/api/v1',
      TAANS_CATALOG_TIMEOUT_MS: 10000,
      TAANS_CATALOG_PAGE_SIZE: 20,
      TAANS_CATALOG_MAX_PAGES: 100,
      TAANS_CATALOG_MAX_PRODUCTS: 2000,
      TAANS_CATALOG_SCAN_TIMEOUT_MS: 120000,
      TAANS_CATALOG_MAX_SNAPSHOT_BYTES: 16777216,
      RELEASE_COMMIT: null,
    });
  });

  it('normalizes URL trailing slashes and parses the port', () => {
    const result = parseEnv({
      PORT: '6002',
      CLIENT_ORIGIN: 'http://localhost:9379/',
      AUTH_SERVICE_BASE_URL: 'http://localhost:3000/api/v1/',
    });

    expect(result.PORT).toBe(6002);
    expect(result.CLIENT_ORIGIN).toBe('http://localhost:9379');
    expect(result.AUTH_SERVICE_BASE_URL).toBe('http://localhost:3000/api/v1');
  });

  it.each([
    { PORT: '0' },
    { PORT: '65536' },
    { PORT: 'invalid' },
    { PORT: '2.5' },
    { NODE_ENV: 'staging' },
    { LOG_LEVEL: 'verbose' },
    { CLIENT_ORIGIN: 'https://example.com/path' },
    { AUTH_SERVICE_BASE_URL: 'ftp://example.com/api' },
    { AUTH_SERVICE_BASE_URL: 'https://user:password@example.com/api' },
    { TAANS_CATALOG_BASE_URL: 'https://example.com/api?secret=example' },
    { RELEASE_COMMIT: 'abc' },
  ])('rejects invalid configuration %#', (input) => {
    expect(() => parseEnv(input)).toThrow(EnvironmentError);
  });

  it('uses quiet test logging unless explicitly configured', () => {
    expect(parseEnv({ NODE_ENV: 'test' }).LOG_LEVEL).toBe('silent');
    expect(parseEnv({ NODE_ENV: 'test', LOG_LEVEL: 'debug' }).LOG_LEVEL).toBe('debug');
  });

  it('requires explicit URLs in production', () => {
    expect(() => parseEnv({ NODE_ENV: 'production' })).toThrow(EnvironmentError);
  });

  it('defaults production to a container-compatible host', () => {
    const env = parseEnv({
      NODE_ENV: 'production',
      CLIENT_ORIGIN: 'https://frontend.example',
      AUTH_SERVICE_BASE_URL: 'https://auth.example/api/v1',
      TAANS_CATALOG_BASE_URL: 'https://catalog.example/api/v1',
      RELEASE_COMMIT: 'a'.repeat(40),
    });

    expect(env.HOST).toBe('0.0.0.0');
    expect(env.RELEASE_COMMIT).toBe('a'.repeat(40));
  });

  it('does not include invalid secret values in errors', () => {
    try {
      parseEnv({
        AUTH_SERVICE_BASE_URL: 'https://user:secret@example.com/api',
      });
      throw new Error('Expected configuration to fail');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(EnvironmentError);
      expect(error).toMatchObject({
        message: 'Invalid environment configuration',
        fields: ['AUTH_SERVICE_BASE_URL'],
      });
      expect(JSON.stringify(error)).not.toContain('secret');
    }
  });
});
