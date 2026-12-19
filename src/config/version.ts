import { readFileSync } from 'node:fs';
import { z } from 'zod';

const packageSchema = z.object({ version: z.string().min(1) });

export function readServiceVersion(): string {
  // This location works in both src/config and dist/config.
  const metadata: unknown = JSON.parse(
    readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
  );

  return packageSchema.parse(metadata).version;
}
