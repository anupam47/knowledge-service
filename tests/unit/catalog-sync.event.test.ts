import { describe, expect, it } from 'vitest';

import {
  CATALOG_INGESTION_TOPIC,
  createCatalogSyncRequestedEvent,
  parseCatalogSyncRequestedEvent,
} from '../../src/modules/knowledge/ingestion/catalog-sync.event.js';

const jobId = '11111111-1111-4111-8111-111111111111';

const correlationId = 'request-123';

const validEvent = {
  eventId: '22222222-2222-4222-8222-222222222222',
  eventType: 'catalog.sync.requested',
  schemaVersion: 1,
  occurredAt: '2026-12-21T08:00:00.000Z',
  aggregateKey: 'catalog:taans',
  correlationId,
  payload: {
    jobId,
  },
};

describe('Catalogue synchronization event', () => {
  it('uses the versioned ingestion topic', () => {
    expect(CATALOG_INGESTION_TOPIC).toBe('knowledge.ingestion.v1');
  });

  it('creates a valid synchronization event', () => {
    const event = createCatalogSyncRequestedEvent(jobId, correlationId);

    expect(event.eventType).toBe('catalog.sync.requested');
    expect(event.schemaVersion).toBe(1);
    expect(event.aggregateKey).toBe('catalog:taans');
    expect(event.correlationId).toBe(correlationId);
    expect(event.payload).toEqual({ jobId });

    expect(parseCatalogSyncRequestedEvent(event)).toEqual(event);
  });

  it('creates a unique event ID for each event', () => {
    const first = createCatalogSyncRequestedEvent(jobId, correlationId);
    const second = createCatalogSyncRequestedEvent(jobId, correlationId);

    expect(first.eventId).not.toBe(second.eventId);
  });

  it('accepts a valid event', () => {
    expect(parseCatalogSyncRequestedEvent(validEvent)).toEqual(validEvent);
  });

  it.each([
    {
      name: 'unsupported event type',
      input: { ...validEvent, eventType: 'unknown.event' },
    },
    {
      name: 'unsupported schema version',
      input: { ...validEvent, schemaVersion: 2 },
    },
    {
      name: 'invalid event ID',
      input: { ...validEvent, eventId: 'invalid' },
    },
    {
      name: 'invalid job ID',
      input: { ...validEvent, payload: { jobId: 'invalid' } },
    },
    {
      name: 'invalid timestamp',
      input: { ...validEvent, occurredAt: 'invalid' },
    },
    {
      name: 'invalid aggregate key',
      input: { ...validEvent, aggregateKey: 'unknown' },
    },
    {
      name: 'empty correlation ID',
      input: { ...validEvent, correlationId: '' },
    },
    {
      name: 'unexpected envelope field',
      input: { ...validEvent, accessToken: 'synthetic-token' },
    },
    {
      name: 'unexpected payload field',
      input: {
        ...validEvent,
        payload: { jobId, accessToken: 'synthetic-token' },
      },
    },
  ])('rejects $name', ({ input }) => {
    expect(() => parseCatalogSyncRequestedEvent(input)).toThrow(
      'Invalid catalogue synchronization event',
    );
  });
});
