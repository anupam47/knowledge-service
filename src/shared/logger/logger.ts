import pino, { type DestinationStream, type Logger, type LoggerOptions } from 'pino';
import type { Environment } from '../../config/env.js';

// Defence in depth: structured fields should still be explicitly allowlisted.
// This redaction list is not a substitute for avoiding secret data in log calls.
const sensitiveFields = [
  'authorization',
  'cookie',
  'password',
  'accessToken',
  'refreshToken',
  'apiKey',
  'secret',
  '*.authorization',
  '*.cookie',
  '*.password',
  '*.accessToken',
  '*.refreshToken',
  '*.apiKey',
  '*.secret',
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
];

export function createLogger(env: Environment, destination?: DestinationStream): Logger {
  const options: LoggerOptions = {
    name: env.SERVICE_NAME,
    level: env.LOG_LEVEL,
    base: {
      service: env.SERVICE_NAME,
      environment: env.NODE_ENV,
    },
    redact: {
      paths: sensitiveFields,
      censor: '[REDACTED]',
    },
  };

  return destination === undefined ? pino(options) : pino(options, destination);
}
