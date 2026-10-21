import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { shouldUseKafka } from '../config/runtime-flags';
import { ObservabilityModule } from '../observability/observability.module';
import { AuthModule } from '../auth/auth.module';
import { CommandBus, QueryBus } from './application-bus.service';
import { DomainEventsService } from './domain-events.service';
import { IdempotencyService } from './idempotency.service';
import { InboxService } from './inbox.service';
import {
  INTEGRATION_EVENT_PUBLISHER,
  NoopIntegrationEventPublisher,
} from './integration-event-publisher';
import { KafkaIntegrationEventPublisher } from './kafka-integration-event-publisher';
import { KafkaInboxAttemptService } from './kafka-inbox-attempt.service';
import { KafkaInboxConsumerService } from './kafka-inbox-consumer.service';
import { OutboxService } from './outbox.service';
import { OutboxNotificationDispositionService } from './outbox-notification-disposition.service';
import { OutboxObservabilityService } from './outbox-observability.service';
import { OutboxPublishedObserver } from './outbox-published.observer';
import { RedisRealtimeEffectPublisher } from './redis-realtime-effect.publisher';
import { IntegrationEventEffectsRegistry } from './integration-event-effects.registry';
import { IdempotencyCommandsController } from './idempotency-commands.controller';

@Global()
@Module({
  imports: [AuthModule, ObservabilityModule],
  controllers: [IdempotencyCommandsController],
  providers: [
    CommandBus,
    QueryBus,
    DomainEventsService,
    IdempotencyService,
    InboxService,
    OutboxService,
    OutboxNotificationDispositionService,
    OutboxObservabilityService,
    OutboxPublishedObserver,
    RedisRealtimeEffectPublisher,
    IntegrationEventEffectsRegistry,
    KafkaInboxAttemptService,
    KafkaInboxConsumerService,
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
    InboxService,
    OutboxService,
    OutboxNotificationDispositionService,
    OutboxObservabilityService,
    OutboxPublishedObserver,
    RedisRealtimeEffectPublisher,
    IntegrationEventEffectsRegistry,
    KafkaInboxAttemptService,
    KafkaInboxConsumerService,
    INTEGRATION_EVENT_PUBLISHER,
  ],
})
export class DomainEventsModule {}
