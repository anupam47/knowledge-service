import { randomUUID } from 'node:crypto';

import { z } from 'zod';

import { AppError } from '../../../shared/errors/app-error.js';

export const CATALOG_INGESTION_TOPIC = 'knowledge.ingestion.v1';

const catalogSyncRequestedEventSchema = z
  .object({
    eventId: z.string().uuid(),

    eventType: z.literal('catalog.sync.requested'),

    schemaVersion: z.literal(1),

    occurredAt: z.string().datetime(),

    aggregateKey: z.literal('catalog:taans'),

    correlationId: z.string().min(1).max(128),

    payload: z
      .object({
        jobId: z.string().uuid(),
      })
      .strict(),
  })
  .strict();

export type CatalogSyncRequestedEvent = z.infer<typeof catalogSyncRequestedEventSchema>;

export function parseCatalogSyncRequestedEvent(input: unknown): CatalogSyncRequestedEvent {
  const result = catalogSyncRequestedEventSchema.safeParse(input);

  if (!result.success) {
    throw new AppError('CATALOG_EVENT_INVALID', 400, 'Invalid catalogue synchronization event');
  }

  return result.data;
}

export function createCatalogSyncRequestedEvent(
  jobId: string,
  correlationId: string,
): CatalogSyncRequestedEvent {
  return parseCatalogSyncRequestedEvent({
    eventId: randomUUID(),
    eventType: 'catalog.sync.requested',
    schemaVersion: 1,
    occurredAt: new Date().toISOString(),
    aggregateKey: 'catalog:taans',
    correlationId,
    payload: {
      jobId,
    },
  });
}
