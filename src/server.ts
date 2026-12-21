import { createServer, type Server } from 'node:http';
import { config as loadDotEnv } from 'dotenv';

import { createApp } from './app.js';

import { createRagIntegration } from './modules/knowledge/rag/rag.integration.js';

import { createCatalogSyncRequestIntegration } from './modules/knowledge/ingestion/catalog-sync-request.integration.js';

import { EnvironmentError, parseEnv } from './config/env.js';
import { parsePostgresEnv } from './config/postgres-env.js';
import { readServiceVersion } from './config/version.js';

import { createPostgresDatabase } from './integrations/postgres/postgres.database.js';

import { DatabaseReadinessProbe } from './shared/health/database-readiness.js';
import { closeApplicationResources } from './shared/lifecycle/resource-shutdown.js';

import { createLogger } from './shared/logger/logger.js';
import { safeErrorDetails } from './shared/logger/safe-error-details.js';

import { RuntimeState } from './shared/runtime-state.js';

const SHUTDOWN_TIMEOUT_MS = 10000;

async function bootstrap(): Promise<void> {
  loadDotEnv({
    path: process.env.DOTENV_CONFIG_PATH ?? '.env',
    quiet: true,
  });

  const env = parseEnv(process.env);

  const postgresEnv = parsePostgresEnv(process.env, env.NODE_ENV);

  const version = readServiceVersion();
  const logger = createLogger(env);
  const runtime = new RuntimeState();

  const database = createPostgresDatabase(postgresEnv, logger);

  const readiness = new DatabaseReadinessProbe(database);

  let server: Server | null = null;
  let shuttingDown = false;
  let shutdownPromise: Promise<void> | null = null;

  function shutdown(reason: string): Promise<void> {
    if (shutdownPromise !== null) {
      return shutdownPromise;
    }

    shuttingDown = true;

    runtime.markNotAcceptingTraffic();

    logger.info({ reason }, 'Shutdown requested');

    shutdownPromise = (async () => {
      const deadline = setTimeout(() => {
        logger.error('Shutdown deadline exceeded');

        server?.closeAllConnections();

        process.exit(1);
      }, SHUTDOWN_TIMEOUT_MS);

      try {
        const successful = await closeApplicationResources(server, database, logger);

        if (!successful) {
          process.exitCode = 1;
        }
      } finally {
        clearTimeout(deadline);
      }
    })();

    return shutdownPromise;
  }

  // Register before the database startup check so signals are
  // handled even while PostgreSQL initialization is in progress.
  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });

  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  try {
    const databaseReachable = await database.ping();

    if (shuttingDown) {
      return;
    }

    if (!databaseReachable) {
      logger.fatal('PostgreSQL startup connectivity check failed');

      process.exitCode = 1;

      await shutdown('database_startup_failure');

      return;
    }

    logger.info('PostgreSQL startup connectivity verified');

    const ragService = createRagIntegration(env, database);

    const catalogSyncService = createCatalogSyncRequestIntegration(
      env,
      postgresEnv,
      database,
      logger,
    );

    const httpServer = createServer(
      createApp(
        env,
        runtime,
        version,
        logger,
        readiness,
        undefined,
        ragService,
        catalogSyncService,
      ),
    );

    server = httpServer;

    httpServer.on('error', (error: Error) => {
      runtime.markNotAcceptingTraffic();

      logger.fatal({ error: safeErrorDetails(error) }, 'HTTP server failed');

      process.exitCode = 1;

      void shutdown('http_server_error');
    });

    httpServer.once('listening', () => {
      if (shuttingDown) {
        return;
      }

      runtime.markAcceptingTraffic();

      logger.info(
        {
          port: env.PORT,
          version,
        },
        'Knowledge service started',
      );
    });

    httpServer.listen(env.PORT, env.HOST);
  } catch (error: unknown) {
    if (!shuttingDown) {
      logger.fatal({ error: safeErrorDetails(error) }, 'Application bootstrap failed');

      process.exitCode = 1;

      await shutdown('bootstrap_failure');
    }
  }
}

void bootstrap().catch((error: unknown) => {
  if (error instanceof EnvironmentError) {
    console.error('Invalid environment configuration', {
      fields: error.fields,
    });
  } else {
    console.error('Application bootstrap failed');
  }

  process.exitCode = 1;
});
