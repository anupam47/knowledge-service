import { describe, expect, it, vi } from 'vitest';

import type {
  ClaimedOutboxEvent,
  EventOutboxRepository,
} from '../../src/modules/knowledge/events/event-outbox.repository.js';

import { OutboxPublisherService } from '../../src/modules/knowledge/events/outbox-publisher.service.js';

import {
  createCatalogSyncRequestedEvent,
  type CatalogSyncRequestedEvent,
} from '../../src/modules/knowledge/ingestion/catalog-sync.event.js';

const JOB_ID = '11111111-1111-4111-8111-111111111111';
const LEASE_TOKEN = '22222222-2222-4222-8222-222222222222';

const event = createCatalogSyncRequestedEvent(JOB_ID, 'publisher-test');

function createFixture() {
  const claim: ClaimedOutboxEvent = {
    eventId: event.eventId,
    jobId: JOB_ID,
    envelope: event,
    leaseToken: LEASE_TOKEN,
    attemptCount: 1,
  };

  const claimNext = vi.fn<EventOutboxRepository['claimNext']>().mockResolvedValue(claim);

  const markPublished = vi.fn<EventOutboxRepository['markPublished']>().mockResolvedValue(true);

  const reschedule = vi.fn<EventOutboxRepository['reschedule']>().mockResolvedValue(true);

  const publish = vi
    .fn<(event: CatalogSyncRequestedEvent) => Promise<void>>()
    .mockResolvedValue(undefined);

  const service = new OutboxPublisherService({ claimNext, markPublished, reschedule }, publish);

  return {
    claim,
    claimNext,
    markPublished,
    reschedule,
    publish,
    service,
  };
}

describe('Outbox publisher service', () => {
  it('does nothing when no event is eligible', async () => {
    const fixture = createFixture();

    fixture.claimNext.mockResolvedValue(null);

    expect(await fixture.service.publishNext()).toEqual({
      status: 'idle',
    });

    expect(fixture.publish).not.toHaveBeenCalled();
  });

  it('marks an event published only after broker acknowledgement', async () => {
    const fixture = createFixture();

    fixture.publish.mockImplementation(() => {
      expect(fixture.markPublished).not.toHaveBeenCalled();

      return Promise.resolve();
    });

    expect(await fixture.service.publishNext()).toMatchObject({
      status: 'published',
      eventId: event.eventId,
    });

    expect(fixture.publish).toHaveBeenCalledWith(event);

    expect(fixture.markPublished).toHaveBeenCalledWith(event.eventId, LEASE_TOKEN);
  });

  it('reschedules a failed broker publication', async () => {
    const fixture = createFixture();

    fixture.publish.mockRejectedValue(new Error('Broker unavailable'));

    expect(await fixture.service.publishNext()).toMatchObject({
      status: 'rescheduled',
    });

    expect(fixture.markPublished).not.toHaveBeenCalled();

    expect(fixture.reschedule).toHaveBeenCalledWith(event.eventId, LEASE_TOKEN, 1000);
  });

  it('bounds exponential publishing backoff', async () => {
    const fixture = createFixture();

    fixture.claimNext.mockResolvedValue({
      ...fixture.claim,
      attemptCount: 20,
    });

    fixture.publish.mockRejectedValue(new Error('Broker unavailable'));

    await fixture.service.publishNext();

    expect(fixture.reschedule).toHaveBeenCalledWith(event.eventId, LEASE_TOKEN, 60_000);
  });

  it('does not report publication success after losing the lease', async () => {
    const fixture = createFixture();

    fixture.markPublished.mockResolvedValue(false);

    expect(await fixture.service.publishNext()).toMatchObject({
      status: 'lease_lost',
    });
  });

  it('preserves the crash window when the database update fails after ack', async () => {
    const fixture = createFixture();

    fixture.markPublished.mockRejectedValue(new Error('Database unavailable'));

    await expect(fixture.service.publishNext()).rejects.toThrow('Database unavailable');

    expect(fixture.publish).toHaveBeenCalledOnce();

    expect(fixture.reschedule).not.toHaveBeenCalled();
  });

  it('rejects an invalid persisted event before publishing', async () => {
    const fixture = createFixture();

    fixture.claimNext.mockResolvedValue({
      ...fixture.claim,
      envelope: {},
    });

    await expect(fixture.service.publishNext()).rejects.toMatchObject({
      code: 'CATALOG_EVENT_INVALID',
    });

    expect(fixture.publish).not.toHaveBeenCalled();
  });
});
