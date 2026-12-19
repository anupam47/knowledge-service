import { createServer } from 'node:http';
import { config as loadDotEnv } from 'dotenv';
import { createApp } from './app.js';
import { EnvironmentError, parseEnv } from './config/env.js';
import { readServiceVersion } from './config/version.js';
import { RuntimeState } from './shared/runtime-state.js';
import { createLogger } from './shared/logger/logger.js';
import { safeErrorDetails } from './shared/logger/safe-error-details.js';

function bootstrap(): void {
  loadDotEnv({
    path: process.env.DOTENV_CONFIG_PATH ?? '.env',
    quiet: true,
  });

  const env = parseEnv(process.env);
  const version = readServiceVersion();
  const logger = createLogger(env);
  const runtime = new RuntimeState();
  const server = createServer(createApp(env, runtime, version, logger));

  let shuttingDown = false;

  function shutdown(signal: NodeJS.Signals): void {
    if (shuttingDown) {
      return;
    }

    shuttingDown = true;
    runtime.markNotAcceptingTraffic();

    logger.info({ signal }, 'Shutdown requested');

    const deadline = setTimeout(() => {
      logger.error('Shutdown deadline exceeded');
      process.exitCode = 1;
      server.closeAllConnections();
    }, 10000);

    deadline.unref();

    server.close((error) => {
      clearTimeout(deadline);

      if (error) {
        logger.error({ error: safeErrorDetails(error) }, 'HTTP server shutdown failed');
        process.exitCode = 1;
        return;
      }

      logger.info('HTTP server stopped');
    });
  }

  server.once('error', (error: Error) => {
    runtime.markNotAcceptingTraffic();
    logger.fatal({ error: safeErrorDetails(error) }, 'HTTP server failed');
    process.exitCode = 1;
  });

  server.once('listening', () => {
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

  process.once('SIGINT', () => {
    shutdown('SIGINT');
  });

  process.once('SIGTERM', () => {
    shutdown('SIGTERM');
  });

  server.listen(env.PORT, env.HOST);
}

try {
  bootstrap();
} catch (error: unknown) {
  if (error instanceof EnvironmentError) {
    console.error('Invalid environment configuration', { fields: error.fields });
  } else {
    console.error('Application bootstrap failed');
  }

  process.exitCode = 1;
}
