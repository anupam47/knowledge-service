import cors from 'cors';
import helmet from 'helmet';
import type { RequestHandler } from 'express';
import type { Environment } from '../../config/env.js';
import { REQUEST_ID_HEADER } from '../logger/http-logger.js';

export function createSecurityMiddleware(env: Environment): RequestHandler[] {
  return [
    helmet(),
    cors({
      origin: (origin, callback) => {
        // CORS controls browser access. It does not authenticate a caller.
        callback(null, origin === undefined || origin === env.CLIENT_ORIGIN);
      },
      methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Authorization', 'Content-Type'],
      exposedHeaders: [REQUEST_ID_HEADER],
      credentials: false,
    }),
  ];
}
