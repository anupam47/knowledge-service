import { z } from 'zod';

function isHttpUrl(value: string, originOnly: boolean): boolean {
  try {
    const url = new URL(value);

    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      (!originOnly || url.pathname === '/')
    );
  } catch {
    return false;
  }
}

const originSchema = z
  .string()
  .trim()
  .refine((value) => isHttpUrl(value, true), 'Expected an HTTP(S) origin')
  .transform((value) => new URL(value).origin);

const apiBaseUrlSchema = z
  .string()
  .trim()
  .refine((value) => isHttpUrl(value, false), 'Expected an HTTP(S) API base URL')
  .transform((value) => value.replace(/\/+$/u, ''));

const rawEnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    SERVICE_NAME: z.literal('knowledge-service').default('knowledge-service'),
    HOST: z.string().trim().min(1).optional(),
    PORT: z.coerce.number().int().min(1).max(65535).default(5002),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).optional(),
    CLIENT_ORIGIN: originSchema.optional(),
    AUTH_SERVICE_BASE_URL: apiBaseUrlSchema.optional(),
    AUTH_SERVICE_TIMEOUT_MS: z.coerce.number().int().min(100).max(30000).default(5000),
    AUTH_SERVICE_MAX_IN_FLIGHT: z.coerce.number().int().min(1).max(128).default(16),
    TAANS_CATALOG_BASE_URL: apiBaseUrlSchema.optional(),
    TAANS_CATALOG_TIMEOUT_MS: z.coerce.number().int().min(100).max(30000).default(10000),
    TAANS_CATALOG_PAGE_SIZE: z.coerce.number().int().min(1).max(100).default(20),
    TAANS_CATALOG_MAX_PAGES: z.coerce.number().int().min(1).max(1000).default(100),
    TAANS_CATALOG_MAX_PRODUCTS: z.coerce.number().int().min(1).max(10000).default(2000),
    TAANS_CATALOG_SCAN_TIMEOUT_MS: z.coerce.number().int().min(1000).max(300000).default(120000),
    TAANS_CATALOG_MAX_SNAPSHOT_BYTES: z.coerce
      .number()
      .int()
      .min(1024)
      .max(67108864)
      .default(16777216),
    RELEASE_COMMIT: z
      .string()
      .regex(/^[a-fA-F0-9]{40}$/u)
      .optional(),
  })
  .superRefine((value, context) => {
    if (value.NODE_ENV !== 'production') {
      return;
    }

    for (const key of [
      'CLIENT_ORIGIN',
      'AUTH_SERVICE_BASE_URL',
      'TAANS_CATALOG_BASE_URL',
    ] as const) {
      if (value[key] === undefined) {
        context.addIssue({
          code: 'custom',
          path: [key],
          message: 'Required in production',
        });
      }
    }
  });

export class EnvironmentError extends Error {
  constructor(public readonly fields: readonly string[]) {
    super('Invalid environment configuration');
    this.name = 'EnvironmentError';
  }
}

export function parseEnv(input: Record<string, string | undefined>) {
  const result = rawEnvSchema.safeParse(input);

  if (!result.success) {
    const fields = [
      ...new Set(result.error.issues.map((issue) => issue.path.map(String).join('.'))),
    ];

    throw new EnvironmentError(fields);
  }

  const value = result.data;

  return {
    NODE_ENV: value.NODE_ENV,
    SERVICE_NAME: value.SERVICE_NAME,
    HOST: value.HOST ?? (value.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1'),
    PORT: value.PORT,
    LOG_LEVEL: value.LOG_LEVEL ?? (value.NODE_ENV === 'test' ? 'silent' : 'info'),
    CLIENT_ORIGIN: value.CLIENT_ORIGIN ?? 'http://localhost:8379',
    AUTH_SERVICE_BASE_URL: value.AUTH_SERVICE_BASE_URL ?? 'http://localhost:3000/api/v1',
    AUTH_SERVICE_TIMEOUT_MS: value.AUTH_SERVICE_TIMEOUT_MS,
    AUTH_SERVICE_MAX_IN_FLIGHT: value.AUTH_SERVICE_MAX_IN_FLIGHT,
    TAANS_CATALOG_BASE_URL: value.TAANS_CATALOG_BASE_URL ?? 'http://localhost:3000/api/v1',
    TAANS_CATALOG_TIMEOUT_MS: value.TAANS_CATALOG_TIMEOUT_MS,
    TAANS_CATALOG_PAGE_SIZE: value.TAANS_CATALOG_PAGE_SIZE,
    TAANS_CATALOG_MAX_PAGES: value.TAANS_CATALOG_MAX_PAGES,
    TAANS_CATALOG_MAX_PRODUCTS: value.TAANS_CATALOG_MAX_PRODUCTS,
    TAANS_CATALOG_SCAN_TIMEOUT_MS: value.TAANS_CATALOG_SCAN_TIMEOUT_MS,
    TAANS_CATALOG_MAX_SNAPSHOT_BYTES: value.TAANS_CATALOG_MAX_SNAPSHOT_BYTES,
    RELEASE_COMMIT: value.RELEASE_COMMIT ?? null,
  };
}

export type Environment = ReturnType<typeof parseEnv>;
