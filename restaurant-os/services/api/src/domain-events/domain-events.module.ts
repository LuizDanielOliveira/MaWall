import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { shouldUseKafka } from '../config/runtime-flags';
import { ObservabilityModule } from '../observability/observability.module';
import { CommandBus, QueryBus } from './application-bus.service';
import { DomainEventsService } from './domain-events.service';
import { IdempotencyService } from './idempotency.service';
import {
  INTEGRATION_EVENT_PUBLISHER,
  NoopIntegrationEventPublisher,
} from './integration-event-publisher';
import { KafkaIntegrationEventPublisher } from './kafka-integration-event-publisher';
import { OutboxService } from './outbox.service';
import { OutboxObservabilityService } from './outbox-observability.service';

@Global()
@Module({
  imports: [ObservabilityModule],
  providers: [
    CommandBus,
    QueryBus,
    DomainEventsService,
    IdempotencyService,
    OutboxService,
    OutboxObservabilityService,
    KafkaIntegrationEventPublisher,
    NoopIntegrationEventPublisher,
    {
      provide: INTEGRATION_EVENT_PUBLISHER,
      inject: [
        ConfigService,
        KafkaIntegrationEventPublisher,
        NoopIntegrationEventPublisher,
      ],
      useFactory: (
        configService: ConfigService,
        kafkaPublisher: KafkaIntegrationEventPublisher,
        noopPublisher: NoopIntegrationEventPublisher,
      ) => (shouldUseKafka(configService) ? kafkaPublisher : noopPublisher),
    },
  ],
  exports: [
    CommandBus,
    QueryBus,
    DomainEventsService,
    IdempotencyService,
    OutboxService,
    INTEGRATION_EVENT_PUBLISHER,
  ],
})
export class DomainEventsModule {}
