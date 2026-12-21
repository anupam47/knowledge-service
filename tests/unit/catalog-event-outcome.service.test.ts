import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PostgresDatabase } from '../../src/integrations/postgres/postgres.database.js';

import type { PostgresQueryExecutor } from '../../src/integrations/postgres/postgres.transaction.js';

import { CatalogEventOutcomeService } from '../../src/modules/knowledge/events/catalog-event-outcome.service.js';

import {
  CatalogRetryRepository,
  type CatalogAttempt,
} from '../../src/modules/knowledge/events/catalog-retry.repository.js';

import { DeadLetterRepository } from '../../src/modules/knowledge/events/dead-letter.repository.js';

import { ProcessedEventRepository } from '../../src/modules/knowledge/events/processed-event.repository.js';

import { EventOutboxRepository } from '../../src/modules/knowledge/events/event-outbox.repository.js';

import { createCatalogSyncRequestedEvent } from '../../src/modules/knowledge/ingestion/catalog-sync.event.js';

const JOB_ID = '11111111-1111-4111-8111-111111111111';

const RETRY_JOB_ID = '22222222-2222-4222-8222-222222222222';

const event = createCatalogSyncRequestedEvent(JOB_ID, 'outcome-verification');

const delivery = {
  consumerGroup: 'knowledge.ingestion.worker.v1',
  topic: 'knowledge.ingestion.v1',
  partition: 1,
  offset: '10',
};

function createFixture(overrides: Partial<CatalogAttempt> = {}) {
  const transaction: PostgresQueryExecutor = {
    query: () => Promise.reject(new Error('Unexpected query')),
  };

  const database: Pick<PostgresDatabase, 'withTransaction'> = {
    withTransaction: (work) => work(transaction),
  };

  const job: CatalogAttempt = {
    id: JOB_ID,
    status: 'completed',
    failure_code: null,
    attempt_number: 1,
    ...overrides,
  };

  const lock = vi.spyOn(CatalogRetryRepository.prototype, 'lockTerminalJob').mockResolvedValue(job);

  const retry = vi
    .spyOn(CatalogRetryRepository.prototype, 'createRetry')
    .mockResolvedValue(RETRY_JOB_ID);

  const findJobId = vi
    .spyOn(ProcessedEventRepository.prototype, 'findJobId')
    .mockResolvedValue(null);

  const record = vi
    .spyOn(ProcessedEventRepository.prototype, 'recordTerminal')
    .mockResolvedValue(undefined);

  const enqueue = vi.spyOn(EventOutboxRepository.prototype, 'enqueue').mockResolvedValue(undefined);

  const deadLetter = vi
    .spyOn(DeadLetterRepository.prototype, 'create')
    .mockResolvedValue(undefined);

  const service = new CatalogEventOutcomeService(database);

  return {
    lock,
    retry,
    findJobId,
    record,
    enqueue,
    deadLetter,
    execute: () => service.finalize(event, delivery),
  };
}

describe('Atomic catalogue event outcomes', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('records successful processing without scheduling retries', async () => {
    const fixture = createFixture();

    expect(await fixture.execute()).toEqual({
      status: 'completed',
    });

    expect(fixture.lock).toHaveBeenCalledWith(JOB_ID);

    expect(fixture.record).toHaveBeenCalledWith(delivery.consumerGroup, event.eventId, JOB_ID);

    expect(fixture.retry).not.toHaveBeenCalled();
    expect(fixture.deadLetter).not.toHaveBeenCalled();
  });

  it.each([
    { attempt: 1, delayMs: 30_000 },
    { attempt: 2, delayMs: 60_000 },
  ])('schedules a linked retry after attempt $attempt', async ({ attempt, delayMs }) => {
    const fixture = createFixture({
      status: 'partial',
      failure_code: 'EMBEDDING_PROVIDER_TIMEOUT',
      attempt_number: attempt,
    });

    expect(await fixture.execute()).toEqual({
      status: 'retry_scheduled',
      retryJobId: RETRY_JOB_ID,
      delayMs,
    });

    expect(fixture.retry).toHaveBeenCalledWith(JOB_ID);

    expect(fixture.enqueue).toHaveBeenCalledOnce();

    const call = fixture.enqueue.mock.calls[0];

    if (!call) {
      throw new Error('Missing outbox invocation');
    }

    const [retryEvent, scheduledDelay] = call;

    expect(retryEvent.eventId).not.toBe(event.eventId);
    expect(retryEvent.correlationId).toBe(event.correlationId);
    expect(retryEvent.payload.jobId).toBe(RETRY_JOB_ID);
    expect(scheduledDelay).toBe(delayMs);

    expect(fixture.record).toHaveBeenCalledOnce();
    expect(fixture.deadLetter).not.toHaveBeenCalled();
  });

  it('dead-letters exhausted transient failures', async () => {
    const fixture = createFixture({
      status: 'failed',
      failure_code: 'EMBEDDING_PROVIDER_TIMEOUT',
      attempt_number: 3,
    });

    expect(await fixture.execute()).toEqual({
      status: 'dead_lettered',
    });

    expect(fixture.deadLetter).toHaveBeenCalledWith({
      ...delivery,
      eventId: event.eventId,
      jobId: JOB_ID,
      failureCode: 'EMBEDDING_PROVIDER_TIMEOUT',
    });

    expect(fixture.retry).not.toHaveBeenCalled();
    expect(fixture.enqueue).not.toHaveBeenCalled();
    expect(fixture.record).toHaveBeenCalledOnce();
  });

  it('dead-letters permanent failures immediately', async () => {
    const fixture = createFixture({
      status: 'failed',
      failure_code: 'EMBEDDING_PROVIDER_AUTH_FAILED',
    });

    expect(await fixture.execute()).toEqual({
      status: 'dead_lettered',
    });

    expect(fixture.deadLetter).toHaveBeenCalledOnce();
    expect(fixture.retry).not.toHaveBeenCalled();
    expect(fixture.record).toHaveBeenCalledOnce();
  });

  it('does not repeat a durable retry decision', async () => {
    const fixture = createFixture({
      status: 'failed',
      failure_code: 'CATALOG_SERVICE_TIMEOUT',
    });

    fixture.findJobId.mockResolvedValue(JOB_ID);

    expect(await fixture.execute()).toEqual({
      status: 'duplicate',
    });

    expect(fixture.retry).not.toHaveBeenCalled();
    expect(fixture.enqueue).not.toHaveBeenCalled();
    expect(fixture.record).not.toHaveBeenCalled();
    expect(fixture.deadLetter).not.toHaveBeenCalled();
  });

  it('rejects conflicting event ownership', async () => {
    const fixture = createFixture();

    fixture.findJobId.mockResolvedValue(RETRY_JOB_ID);

    await expect(fixture.execute()).rejects.toMatchObject({
      code: 'CATALOG_EVENT_INVALID',
    });

    expect(fixture.record).not.toHaveBeenCalled();
  });

  it('propagates retry outbox persistence failure', async () => {
    const fixture = createFixture({
      status: 'failed',
      failure_code: 'CATALOG_SERVICE_TIMEOUT',
    });

    fixture.enqueue.mockRejectedValue(new Error('Outbox persistence failed'));

    await expect(fixture.execute()).rejects.toThrow('Outbox persistence failed');

    expect(fixture.record).not.toHaveBeenCalled();
  });

  it('propagates dead-letter persistence failure', async () => {
    const fixture = createFixture({
      status: 'failed',
      failure_code: 'CATALOG_SYNC_PROCESSING_FAILED',
    });

    fixture.deadLetter.mockRejectedValue(new Error('Dead-letter persistence failed'));

    await expect(fixture.execute()).rejects.toThrow('Dead-letter persistence failed');

    expect(fixture.record).not.toHaveBeenCalled();
  });

  it('rejects a failed terminal job without a failure code', async () => {
    const fixture = createFixture({
      status: 'failed',
      failure_code: null,
    });

    await expect(fixture.execute()).rejects.toMatchObject({
      code: 'CATALOG_SYNC_STATE_CONFLICT',
    });

    expect(fixture.record).not.toHaveBeenCalled();
  });
});
