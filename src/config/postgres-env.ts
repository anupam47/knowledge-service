import { z } from 'zod';
import { EnvironmentError, type Environment } from './env.js';

function isPostgresUrl(value: string): boolean {
  try {
    const url = new URL(value);

    const username = decodeURIComponent(url.username);
    const password = decodeURIComponent(url.password);
    const database = decodeURIComponent(url.pathname.slice(1));

    return (
      (url.protocol === 'postgres:' || url.protocol === 'postgresql:') &&
      url.hostname.length > 0 &&
      (url.port === '' || Number(url.port) > 0) &&
      username.length > 0 &&
      password.length > 0 &&
      database.length > 0 &&
      !database.includes('/') &&
      !username.includes('\u0000') &&
      !password.includes('\u0000') &&
      !database.includes('\u0000') &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}

const postgresEnvSchema = z.object({
  DATABASE_URL: z
    .string()
    .trim()
    .refine(isPostgresUrl, 'Expected a valid PostgreSQL connection URL'),

  DATABASE_SSL_MODE: z.enum(['disable', 'verify-full']).optional(),

  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),

  DATABASE_CONNECTION_TIMEOUT_MS: z.coerce.number().int().min(100).max(30000).default(5000),

  DATABASE_IDLE_TIMEOUT_MS: z.coerce.number().int().min(1000).max(300000).default(30000),

  DATABASE_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(100).max(120000).default(15000),
});

export function parsePostgresEnv(
  input: Record<string, string | undefined>,
  nodeEnv: Environment['NODE_ENV'],
) {
  const result = postgresEnvSchema.safeParse(input);

  if (!result.success) {
    const fields = [
      ...new Set(result.error.issues.map((issue) => issue.path.map(String).join('.'))),
    ];

    throw new EnvironmentError(fields);
  }

  const sslMode =
    result.data.DATABASE_SSL_MODE ?? (nodeEnv === 'production' ? 'verify-full' : 'disable');

  if (nodeEnv === 'production' && sslMode !== 'verify-full') {
    throw new EnvironmentError(['DATABASE_SSL_MODE']);
  }

  return {
    ...result.data,
    DATABASE_SSL_MODE: sslMode,
  };
}

export type PostgresEnvironment = ReturnType<typeof parsePostgresEnv>;
