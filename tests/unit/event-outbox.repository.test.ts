import type { QueryResult, QueryResultRow } from 'pg';

import { describe, expect, it } from 'vitest';

import type { PostgresQueryExecutor } from '../../src/integrations/postgres/postgres.transaction.js';

import { EventOutboxRepository } from '../../src/modules/knowledge/events/event-outbox.repository.js';

import { createCatalogSyncRequestedEvent } from '../../src/modules/knowledge/ingestion/catalog-sync.event.js';

const JOB_ID = '11111111-1111-4111-8111-111111111111';
const LEASE_TOKEN = '22222222-2222-4222-8222-222222222222';

const event = createCatalogSyncRequestedEvent(JOB_ID, 'outbox-test');

function createFixture(rows: QueryResultRow[] = [], rowCount = rows.length) {
  const calls: {
    statement: string;
    values: readonly unknown[];
  }[] = [];

  const executor: PostgresQueryExecutor = {
    query<Row extends QueryResultRow>(
      statement: string,
      values: readonly unknown[] = [],
    ): Promise<QueryResult<Row>> {
      calls.push({ statement, values });

      return Promise.resolve({
        command: 'UPDATE',
        rows: rows as Row[],
        rowCount,
        oid: 0,
        fields: [],
      });
    },
  };

  return {
    repository: new EventOutboxRepository(executor),
    calls,
  };
}

describe('Event outbox repository', () => {
  it('persists the stable event identity and envelope', async () => {
    const { repository, calls } = createFixture([], 1);

    await repository.enqueue(event);

    expect(calls[0]?.statement).toContain('INSERT INTO knowledge.event_outbox');

    expect(calls[0]?.values).toEqual([event.eventId, JOB_ID, JSON.stringify(event), 0]);
  });

  it('persists delayed publication using PostgreSQL time', async () => {
    const { repository, calls } = createFixture([], 1);

    await repository.enqueue(event, 30_000);

    expect(calls[0]?.values).toEqual([event.eventId, JOB_ID, JSON.stringify(event), 30_000]);

    expect(calls[0]?.statement).toContain('available_at');

    expect(calls[0]?.statement).toContain('CURRENT_TIMESTAMP +');
  });

  it('rejects invalid scheduling delays before SQL', async () => {
    const { repository, calls } = createFixture();

    for (const delay of [-1, 1.5, Infinity, NaN, 300_001]) {
      await expect(repository.enqueue(event, delay)).rejects.toThrow(
        'Invalid outbox scheduling delay',
      );
    }

    expect(calls).toHaveLength(0);
  });

  it('rejects an unsuccessful outbox insertion', async () => {
    const { repository } = createFixture();

    await expect(repository.enqueue(event)).rejects.toThrow('Outbox event could not be created');
  });

  it('claims an eligible event with a bounded lease', async () => {
    const { repository, calls } = createFixture([
      {
        event_id: event.eventId,
        job_id: JOB_ID,
        envelope: event,
        lease_token: LEASE_TOKEN,
        attempt_count: 1,
      },
    ]);

    const result = await repository.claimNext();

    expect(result).toEqual({
      eventId: event.eventId,
      jobId: JOB_ID,
      envelope: event,
      leaseToken: LEASE_TOKEN,
      attemptCount: 1,
    });

    expect(calls[0]?.statement).toContain('FOR UPDATE SKIP LOCKED');

    expect(calls[0]?.statement).toContain('lease_expires_at <= CURRENT_TIMESTAMP');

    expect(calls[0]?.statement).toContain('attempt_count = outbox.attempt_count + 1');

    expect(calls[0]?.values[1]).toBe(60_000);
  });

  it('returns null when no event is eligible', async () => {
    const { repository } = createFixture();

    expect(await repository.claimNext()).toBeNull();
  });

  it('marks publication using the current lease token', async () => {
    const { repository, calls } = createFixture([], 1);

    expect(await repository.markPublished(event.eventId, LEASE_TOKEN)).toBe(true);

    expect(calls[0]?.statement).toContain('AND lease_token = $2');

    expect(calls[0]?.values).toEqual([event.eventId, LEASE_TOKEN]);
  });

  it('rejects publication by a stale lease owner', async () => {
    const { repository } = createFixture();

    expect(await repository.markPublished(event.eventId, LEASE_TOKEN)).toBe(false);
  });

  it('reschedules a failed publishing attempt', async () => {
    const { repository, calls } = createFixture([], 1);

    expect(await repository.reschedule(event.eventId, LEASE_TOKEN, 5000)).toBe(true);

    expect(calls[0]?.statement).toContain('AND lease_token = $2');

    expect(calls[0]?.statement).toContain('CATALOG_SYNC_PUBLISH_FAILED');

    expect(calls[0]?.values).toEqual([event.eventId, LEASE_TOKEN, 5000]);
  });

  it('rejects rescheduling by a stale lease owner', async () => {
    const { repository } = createFixture();

    expect(await repository.reschedule(event.eventId, LEASE_TOKEN, 5000)).toBe(false);
  });
});
