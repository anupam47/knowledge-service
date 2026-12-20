import { describe, expect, it, vi } from 'vitest';

import { parseEnv } from '../../src/config/env.js';

import { closeApplicationResources } from '../../src/shared/lifecycle/resource-shutdown.js';

import { createLogger } from '../../src/shared/logger/logger.js';

const logger = createLogger(
  parseEnv({
    NODE_ENV: 'test',
  }),
);

describe('Application resource shutdown', () => {
  it('closes the HTTP server before closing PostgreSQL', async () => {
    const calls: string[] = [];

    const server = {
      close: vi.fn((done: (error?: Error) => void) => {
        calls.push('http');
        done();
      }),
    };

    const database = {
      close: vi.fn(() => {
        calls.push('postgresql');
        return Promise.resolve();
      }),
    };

    await expect(closeApplicationResources(server, database, logger)).resolves.toBe(true);

    expect(calls).toEqual(['http', 'postgresql']);
  });

  it('closes PostgreSQL when the HTTP server was never created', async () => {
    const database = {
      close: vi.fn(() => Promise.resolve()),
    };

    await expect(closeApplicationResources(null, database, logger)).resolves.toBe(true);

    expect(database.close).toHaveBeenCalledTimes(1);
  });

  it('treats an already stopped HTTP server as closed', async () => {
    const server = {
      close: vi.fn((done: (error?: Error) => void) => {
        done(
          Object.assign(new Error('Server not running'), {
            code: 'ERR_SERVER_NOT_RUNNING',
          }),
        );
      }),
    };

    const database = {
      close: vi.fn(() => Promise.resolve()),
    };

    await expect(closeApplicationResources(server, database, logger)).resolves.toBe(true);

    expect(database.close).toHaveBeenCalledTimes(1);
  });

  it('still closes PostgreSQL when HTTP shutdown fails', async () => {
    const server = {
      close: vi.fn((done: (error?: Error) => void) => {
        done(new Error('HTTP shutdown failure'));
      }),
    };

    const database = {
      close: vi.fn(() => Promise.resolve()),
    };

    await expect(closeApplicationResources(server, database, logger)).resolves.toBe(false);

    expect(database.close).toHaveBeenCalledTimes(1);
  });

  it('reports failure when PostgreSQL pool closure fails', async () => {
    const database = {
      close: vi.fn(() => Promise.reject(new Error('PostgreSQL shutdown failure'))),
    };

    await expect(closeApplicationResources(null, database, logger)).resolves.toBe(false);
  });
});
