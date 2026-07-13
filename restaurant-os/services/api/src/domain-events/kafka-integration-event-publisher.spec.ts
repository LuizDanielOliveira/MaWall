import type { ConfigService } from '@nestjs/config';
import type { PublishableOutboxEvent } from './domain-events.types';
import { KafkaIntegrationEventPublisher } from './kafka-integration-event-publisher';

const TRACEPARENT = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';

type CapturedKafkaInput = {
  messages: Array<{ headers?: Record<string, string> }>;
};

function attachProducer(
  publisher: KafkaIntegrationEventPublisher,
  send: (input: CapturedKafkaInput) => Promise<unknown>,
) {
  (
    publisher as unknown as {
      producer: { send: typeof send } | null;
    }
  ).producer = { send };
}

function config(): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: string) =>
      key === 'KAFKA_BROKERS' ? 'kafka:9092' : fallback,
    ),
  } as unknown as ConfigService;
}

function event(metadata: Record<string, string>): PublishableOutboxEvent {
  return {
    id: 'event-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    topic: 'restaurant.orders.v1',
    partitionKey: 'tenant-1:branch-1',
    eventType: 'order.created',
    eventVersion: 1,
    aggregateType: 'Order',
    aggregateId: 'order-1',
    payload: { id: 'order-1' },
    metadata,
    createdAt: new Date('2026-07-13T00:00:00.000Z'),
  };
}

describe('KafkaIntegrationEventPublisher tracing', () => {
  it('continues a valid outbox trace through the Kafka header', async () => {
    let captured: CapturedKafkaInput | undefined;
    const send = jest.fn((input: CapturedKafkaInput) => {
      captured = input;
      return Promise.resolve([]);
    });
    const publisher = new KafkaIntegrationEventPublisher(config());
    attachProducer(publisher, send);

    await publisher.publish(event({ traceparent: TRACEPARENT }));

    expect(captured?.messages[0]?.headers?.traceparent).toBe(TRACEPARENT);
  });

  it('does not forward an invalid traceparent', async () => {
    let captured: CapturedKafkaInput | undefined;
    const send = jest.fn((input: CapturedKafkaInput) => {
      captured = input;
      return Promise.resolve([]);
    });
    const publisher = new KafkaIntegrationEventPublisher(config());
    attachProducer(publisher, send);

    await publisher.publish(
      event({ traceparent: 'invalid\r\nx-secret: value' }),
    );

    expect(captured?.messages[0]?.headers).not.toHaveProperty('traceparent');
  });
});
