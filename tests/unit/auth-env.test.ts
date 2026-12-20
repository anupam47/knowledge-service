import { describe, expect, it } from 'vitest';

import { EnvironmentError, parseEnv } from '../../src/config/env.js';

describe('Authentication environment configuration', () => {
  it('provides safe default authentication settings', () => {
    const env = parseEnv({});

    expect(env.AUTH_SERVICE_TIMEOUT_MS).toBe(5000);
    expect(env.AUTH_SERVICE_MAX_IN_FLIGHT).toBe(16);
  });

  it('accepts custom authentication configuration', () => {
    const env = parseEnv({
      AUTH_SERVICE_TIMEOUT_MS: '2500',
      AUTH_SERVICE_MAX_IN_FLIGHT: '8',
    });

    expect(env.AUTH_SERVICE_TIMEOUT_MS).toBe(2500);
    expect(env.AUTH_SERVICE_MAX_IN_FLIGHT).toBe(8);
  });

  it('accepts minimum supported values', () => {
    const env = parseEnv({
      AUTH_SERVICE_TIMEOUT_MS: '100',
      AUTH_SERVICE_MAX_IN_FLIGHT: '1',
    });

    expect(env.AUTH_SERVICE_TIMEOUT_MS).toBe(100);
    expect(env.AUTH_SERVICE_MAX_IN_FLIGHT).toBe(1);
  });

  it('accepts maximum supported values', () => {
    const env = parseEnv({
      AUTH_SERVICE_TIMEOUT_MS: '30000',
      AUTH_SERVICE_MAX_IN_FLIGHT: '128',
    });

    expect(env.AUTH_SERVICE_TIMEOUT_MS).toBe(30000);
    expect(env.AUTH_SERVICE_MAX_IN_FLIGHT).toBe(128);
  });

  it.each(['', '0', '-1', '99', '100.5', '30001', 'Infinity', 'invalid'])(
    'rejects invalid authentication timeout: %s',
    (value) => {
      expect(() => {
        parseEnv({
          AUTH_SERVICE_TIMEOUT_MS: value,
        });
      }).toThrow(EnvironmentError);
    },
  );

  it.each(['', '0', '-1', '1.5', '129', 'Infinity', 'invalid'])(
    'rejects invalid authentication concurrency: %s',
    (value) => {
      expect(() => {
        parseEnv({
          AUTH_SERVICE_MAX_IN_FLIGHT: value,
        });
      }).toThrow(EnvironmentError);
    },
  );

  it('supports explicit production authentication settings', () => {
    const env = parseEnv({
      NODE_ENV: 'production',
      CLIENT_ORIGIN: 'https://tejas.example',
      AUTH_SERVICE_BASE_URL: 'https://taans.example/api/v1',
      TAANS_CATALOG_BASE_URL: 'https://taans.example/api/v1',
      AUTH_SERVICE_TIMEOUT_MS: '4000',
      AUTH_SERVICE_MAX_IN_FLIGHT: '12',
    });

    expect(env.AUTH_SERVICE_TIMEOUT_MS).toBe(4000);
    expect(env.AUTH_SERVICE_MAX_IN_FLIGHT).toBe(12);
  });
});
