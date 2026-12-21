import { InvalidCatalogMessageError } from '../ingestion/catalog-sync-message.handler.js';

import type { DeadLetterRepository, KafkaDelivery } from './dead-letter.repository.js';

export async function processCatalogDelivery<T>(
  delivery: KafkaDelivery,
  processMessage: () => Promise<T>,
  deadLetters: Pick<DeadLetterRepository, 'recordMalformed'>,
  commitOffset: () => Promise<void>,
): Promise<{ status: 'processed'; result: T } | { status: 'malformed' }> {
  let result: T;

  try {
    result = await processMessage();
  } catch (error: unknown) {
    if (!(error instanceof InvalidCatalogMessageError)) {
      throw error;
    }

    await deadLetters.recordMalformed(delivery);

    await commitOffset();

    return { status: 'malformed' };
  }

  await commitOffset();

  return {
    status: 'processed',
    result,
  };
}
