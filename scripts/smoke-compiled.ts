import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';

import { readServiceVersion } from '../src/config/version.js';
import { parsePostgresEnv } from '../src/config/postgres-env.js';

const FRONTEND_ORIGIN = 'http://localhost:8379';
const STARTUP_TIMEOUT_MS = 20000;
const REQUEST_TIMEOUT_MS = 3000;
const SHUTDOWN_TIMEOUT_MS = 12000;

async function findAvailablePort(): Promise<number> {
  const listener = createServer();

  await new Promise<void>((done, reject) => {
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', done);
  });

  try {
    const address = listener.address();

    if (address === null || typeof address === 'string') {
      throw new Error('Could not obtain a local smoke-test port');
    }

    return address.port;
  } finally {
    await new Promise<void>((done, reject) => {
      listener.close((error) => {
        if (error) {
          reject(error);
          return;
        }

        done();
      });
    });
  }
}

const healthSchema = z.object({
  success: z.literal(true),
  service: z.literal('knowledge-service'),
  status: z.literal('healthy'),
  uptime: z.number().nonnegative(),
  timestamp: z.iso.datetime(),
});

async function waitForStartup(
  baseUrl: string,
  didExit: () => boolean,
  didStart: () => boolean,
): Promise<void> {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;

  while (Date.now() < deadline) {
    if (didExit()) {
      throw new Error('Compiled application exited before becoming ready');
    }

    try {
      const response = await fetch(`${baseUrl}/health`, {
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      const body: unknown = await response.json();

      if (response.status === 200 && healthSchema.safeParse(body).success && didStart()) {
        return;
      }
    } catch {
      // During startup, the local listening socket may not exist yet.
    }

    await delay(100);
  }

  throw new Error('Compiled application did not become healthy before the deadline');
}

async function main(): Promise<void> {
  const port = await findAvailablePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const version = readServiceVersion();

  const postgres = parsePostgresEnv(
    {
      DATABASE_URL: process.env.SMOKE_DATABASE_URL,
      DATABASE_SSL_MODE: 'disable',
    },
    'test',
  );

  const databaseUrl = new URL(postgres.DATABASE_URL);

  if (databaseUrl.hostname !== '127.0.0.1' && databaseUrl.hostname !== 'localhost') {
    throw new Error('Smoke tests require a local PostgreSQL instance');
  }

  // Use explicitly supplied local database configuration; never load environment files here.
  // CI supplies its real commit SHA; local runs do not invent deployment metadata.
  const commit = process.env.GITHUB_SHA;
  if (commit !== undefined && !/^[a-fA-F0-9]{40}$/u.test(commit)) {
    throw new Error('GitHub supplied an invalid GITHUB_SHA');
  }

  const temporaryDirectory = await mkdtemp(join(tmpdir(), 'knowledge-smoke-'));
  let diagnostics = '';

  try {
    const child = spawn(process.execPath, [resolve('dist/server.js')], {
      cwd: temporaryDirectory,
      env: {
        NODE_ENV: 'test',
        SERVICE_NAME: 'knowledge-service',
        HOST: '127.0.0.1',
        PORT: String(port),
        LOG_LEVEL: 'info',
        CLIENT_ORIGIN: FRONTEND_ORIGIN,
        AUTH_SERVICE_BASE_URL: 'http://127.0.0.1:1/api/v1',
        TAANS_CATALOG_BASE_URL: 'http://127.0.0.1:1/api/v1',
        DATABASE_URL: postgres.DATABASE_URL,
        DATABASE_SSL_MODE: 'disable',
        DATABASE_POOL_MAX: '2',
        DATABASE_CONNECTION_TIMEOUT_MS: '3000',
        DATABASE_STATEMENT_TIMEOUT_MS: '5000',
        DOTENV_CONFIG_PATH: join(temporaryDirectory, '.env'),
        ...(commit === undefined ? {} : { RELEASE_COMMIT: commit }),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let exited = false;
    let spawnFailed = false;
    let started = false;

    const closed = new Promise<{
      code: number | null;
      signal: NodeJS.Signals | null;
    }>((done) => {
      child.once('close', (code, signal) => {
        exited = true;
        done({ code, signal });
      });
    });

    child.once('error', () => {
      spawnFailed = true;
    });

    function appendDiagnostics(chunk: string): void {
      diagnostics = (diagnostics + chunk).slice(-8192);
      if (diagnostics.includes('Knowledge service started')) {
        started = true;
      }
    }

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', appendDiagnostics);
    child.stderr.on('data', appendDiagnostics);

    async function stopChild() {
      if (!exited && child.exitCode === null && child.signalCode === null) {
        child.kill('SIGTERM');
      }

      const result = await Promise.race([closed, delay(SHUTDOWN_TIMEOUT_MS, null, { ref: false })]);

      if (result === null) {
        child.kill('SIGKILL');
        await closed;
        throw new Error('Compiled application exceeded the shutdown deadline');
      }

      return result;
    }

    try {
      await waitForStartup(
        baseUrl,
        () => exited || spawnFailed || child.exitCode !== null,
        () => started,
      );

      const health = await fetch(`${baseUrl}/health`, {
        headers: { Origin: FRONTEND_ORIGIN },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      assert.equal(health.status, 200);
      const healthBody: unknown = await health.json();
      healthSchema.parse(healthBody);
      assert.equal(health.headers.get('access-control-allow-origin'), FRONTEND_ORIGIN);
      assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
      assert.match(
        health.headers.get('x-request-id') ?? '',
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
      );

      const readiness = await fetch(`${baseUrl}/ready`, {
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      assert.equal(readiness.status, 200);
      const readinessBody: unknown = await readiness.json();
      assert.deepEqual(readinessBody, {
        success: true,
        service: 'knowledge-service',
        status: 'ready',
        checks: {
          http: 'accepting_traffic',
          postgresql: 'connected',
        },
      });

      const metadata = await fetch(`${baseUrl}/version`, {
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      assert.equal(metadata.status, 200);
      const metadataBody: unknown = await metadata.json();
      assert.deepEqual(metadataBody, {
        service: 'knowledge-service',
        version,
        environment: 'test',
        commit: commit ?? null,
      });

      const missing = await fetch(`${baseUrl}/not-a-route`, {
        headers: { Origin: 'https://unapproved.example' },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      assert.equal(missing.status, 404);
      assert.equal(missing.headers.get('access-control-allow-origin'), null);
      const missingBody: unknown = await missing.json();
      assert.deepEqual(missingBody, {
        success: false,
        error: { code: 'NOT_FOUND', message: 'Route not found' },
      });

      const exit = await stopChild();
      assert.deepEqual(exit, { code: 0, signal: null });
      assert.ok(diagnostics.includes('HTTP server stopped'), 'Expected graceful shutdown log');

      assert.ok(
        diagnostics.includes('PostgreSQL startup connectivity verified'),
        'Expected PostgreSQL startup connectivity log',
      );

      assert.ok(
        diagnostics.includes('PostgreSQL pool closed'),
        'Expected PostgreSQL graceful shutdown log',
      );

      console.info(
        'Compiled application smoke checks passed: health, PostgreSQL readiness, version, CORS, 404, request ID, SIGTERM and database cleanup.',
      );
    } finally {
      if (!exited) {
        await stopChild();
      }
    }
  } catch (error: unknown) {
    if (diagnostics.length > 0) {
      // Only logs from the isolated subprocess configured above are printed.
      console.error(diagnostics);
    }
    throw error;
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Compiled smoke checks failed');
  process.exitCode = 1;
});
