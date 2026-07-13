import { Injectable, Logger } from '@nestjs/common';
import type { PublishableOutboxEvent } from './domain-events.types';

export const INTEGRATION_EVENT_PUBLISHER = Symbol(
  'INTEGRATION_EVENT_PUBLISHER',
);

export interface IntegrationEventPublisher {
  publish(event: PublishableOutboxEvent): Promise<void>;
}

@Injectable()
export class NoopIntegrationEventPublisher implements IntegrationEventPublisher {
  private readonly logger = new Logger(NoopIntegrationEventPublisher.name);

  publish(event: PublishableOutboxEvent): Promise<void> {
    this.logger.debug(
      `Outbox event ready topic=${event.topic} event=${event.eventType} aggregate=${event.aggregateType}:${event.aggregateId}`,
    );
    return Promise.resolve();
  }
}
