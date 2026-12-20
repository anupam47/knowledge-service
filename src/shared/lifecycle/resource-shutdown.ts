import type { Logger } from 'pino';

import { safeErrorDetails } from '../logger/safe-error-details.js';

export interface HttpServerClosePort {
  close(callback: (error?: Error) => void): void;
}

export interface DatabaseClosePort {
  close(): Promise<void>;
}

function closeHttpServer(server: HttpServerClosePort): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error && !('code' in error && error.code === 'ERR_SERVER_NOT_RUNNING')) {
        reject(error);
        return;
      }

      resolve();
    });
  });
}

export async function closeApplicationResources(
  server: HttpServerClosePort | null,
  database: DatabaseClosePort,
  logger: Logger,
): Promise<boolean> {
  let successful = true;

  if (server !== null) {
    try {
      await closeHttpServer(server);

      logger.info('HTTP server stopped');
    } catch (error: unknown) {
      successful = false;

      logger.error({ error: safeErrorDetails(error) }, 'HTTP server shutdown failed');
    }
  }

  try {
    await database.close();

    logger.info('PostgreSQL pool closed');
  } catch (error: unknown) {
    successful = false;

    logger.error({ error: safeErrorDetails(error) }, 'PostgreSQL shutdown failed');
  }

  return successful;
}
