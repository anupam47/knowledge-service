import confluent from '@confluentinc/kafka-javascript';

import {
  CATALOG_INGESTION_TOPIC,
  type CatalogSyncRequestedEvent,
} from '../../modules/knowledge/ingestion/catalog-sync.event.js';

export function createCatalogEventPublisher() {
  const kafka = new confluent.KafkaJS.Kafka({
    kafkaJS: {
      clientId: 'knowledge-service-outbox-publisher',
      brokers: ['127.0.0.1:9092'],
    },
    'broker.address.family': 'v4',
  });

  const createProducer = () =>
    kafka.producer({
      kafkaJS: {
        acks: -1,
        allowAutoTopicCreation: false,
      },
      'message.timeout.ms': 10_000,
      'socket.connection.setup.timeout.ms': 5000,
    });

  let producer: ReturnType<typeof createProducer> | undefined;

  async function close(): Promise<void> {
    const current = producer;

    producer = undefined;

    if (current) {
      await current.disconnect();
    }
  }

  async function publish(event: CatalogSyncRequestedEvent): Promise<void> {
    try {
      if (!producer) {
        producer = createProducer();

        await producer.connect();
      }

      await producer.send({
        topic: CATALOG_INGESTION_TOPIC,
        messages: [
          {
            key: event.aggregateKey,
            value: JSON.stringify(event),
          },
        ],
      });
    } catch (error: unknown) {
      try {
        await close();
      } catch {
        // Preserve the original publishing failure.
      }

      throw error;
    }
  }

  return { publish, close };
}
