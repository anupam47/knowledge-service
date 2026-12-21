import { describe, expect, it, vi } from 'vitest';

import { processCatalogDelivery } from '../../src/modules/knowledge/events/catalog-delivery.service.js';

import { InvalidCatalogMessageError } from '../../src/modules/knowledge/ingestion/catalog-sync-message.handler.js';

import { AppError } from '../../src/shared/errors/app-error.js';

const delivery = {
  consumerGroup: 'knowledge.ingestion.worker.v1',
  topic: 'knowledge.ingestion.v1',
  partition: 1,
  offset: '10',
};

function createFixture() {
  const processMessage = vi.fn<() => Promise<string>>().mockResolvedValue('completed');

  const recordMalformed = vi
    .fn<(input: typeof delivery) => Promise<void>>()
    .mockResolvedValue(undefined);

  const commit = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);

  return {
    processMessage,
    recordMalformed,
    commit,

    execute: () => processCatalogDelivery(delivery, processMessage, { recordMalformed }, commit),
  };
}

describe('Catalogue Kafka delivery', () => {
  it('commits after successful processing', async () => {
    const fixture = createFixture();

    expect(await fixture.execute()).toEqual({
      status: 'processed',
      result: 'completed',
    });

    expect(fixture.commit).toHaveBeenCalledOnce();
    expect(fixture.recordMalformed).not.toHaveBeenCalled();
  });

  it('persists malformed events before committing offsets', async () => {
    const fixture = createFixture();

    fixture.processMessage.mockRejectedValue(new InvalidCatalogMessageError());

    fixture.recordMalformed.mockImplementation(() => {
      expect(fixture.commit).not.toHaveBeenCalled();

      return Promise.resolve();
    });

    expect(await fixture.execute()).toEqual({
      status: 'malformed',
    });

    expect(fixture.recordMalformed).toHaveBeenCalledWith(delivery);
    expect(fixture.commit).toHaveBeenCalledOnce();
  });

  it('does not commit when dead-letter persistence fails', async () => {
    const fixture = createFixture();

    fixture.processMessage.mockRejectedValue(new InvalidCatalogMessageError());

    fixture.recordMalformed.mockRejectedValue(new Error('Database unavailable'));

    await expect(fixture.execute()).rejects.toThrow('Database unavailable');

    expect(fixture.commit).not.toHaveBeenCalled();
  });

  it('does not acknowledge unexpected processing failures', async () => {
    const fixture = createFixture();

    fixture.processMessage.mockRejectedValue(new Error('Processing interrupted'));

    await expect(fixture.execute()).rejects.toThrow('Processing interrupted');

    expect(fixture.recordMalformed).not.toHaveBeenCalled();
    expect(fixture.commit).not.toHaveBeenCalled();
  });

  it('does not misclassify unrelated application errors', async () => {
    const fixture = createFixture();

    fixture.processMessage.mockRejectedValue(
      new AppError('CATALOG_EVENT_INVALID', 500, 'Unexpected internal state'),
    );

    await expect(fixture.execute()).rejects.toMatchObject({
      statusCode: 500,
    });

    expect(fixture.recordMalformed).not.toHaveBeenCalled();
    expect(fixture.commit).not.toHaveBeenCalled();
  });

  it('propagates offset commit failure after durable processing', async () => {
    const fixture = createFixture();

    fixture.commit.mockRejectedValue(new Error('Offset commit failed'));

    await expect(fixture.execute()).rejects.toThrow('Offset commit failed');

    expect(fixture.recordMalformed).not.toHaveBeenCalled();
    expect(fixture.commit).toHaveBeenCalledOnce();
  });
});
