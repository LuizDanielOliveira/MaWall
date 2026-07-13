import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Kafka, type Producer } from 'kafkajs';
import { kafkaBrokers, shouldUseKafka } from '../config/runtime-flags';
import type { PublishableOutboxEvent } from './domain-events.types';
import type { IntegrationEventPublisher } from './integration-event-publisher';

@Injectable()
export class KafkaIntegrationEventPublisher
  implements IntegrationEventPublisher, OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(KafkaIntegrationEventPublisher.name);
  private producer: Producer | null = null;

  constructor(private readonly configService: ConfigService) {}

  async onModuleInit() {
    if (!shouldUseKafka(this.configService)) {
      return;
    }

    const brokers = kafkaBrokers(this.configService);
    if (brokers.length === 0) {
      throw new Error('KAFKA_ENABLED=true exige KAFKA_BROKERS.');
    }

    const kafka = new Kafka({
      clientId: this.configService.get<string>(
        'KAFKA_CLIENT_ID',
        'restaurant-os-api',
      ),
      brokers,
      ssl: this.configService.get<string>('KAFKA_SSL', 'false') === 'true',
    });

    this.producer = kafka.producer();
    await this.producer.connect();
    this.logger.log(`Kafka publisher connected brokers=${brokers.join(',')}`);
  }

  async onModuleDestroy() {
    if (this.producer) {
      await this.producer.disconnect();
      this.producer = null;
    }
  }

  async publish(event: PublishableOutboxEvent) {
    if (!shouldUseKafka(this.configService)) {
      return;
    }

    if (!this.producer) {
      throw new Error('Kafka publisher is enabled but not connected.');
    }

    await this.producer.send({
      topic: event.topic,
      messages: [
        {
          key: event.partitionKey,
          value: JSON.stringify({
            id: event.id,
            tenantId: event.tenantId,
            branchId: event.branchId,
            eventType: event.eventType,
            eventVersion: event.eventVersion,
            aggregateType: event.aggregateType,
            aggregateId: event.aggregateId,
            payload: event.payload,
            metadata: event.metadata,
            createdAt: event.createdAt.toISOString(),
          }),
          headers: {
            eventId: event.id,
            eventType: event.eventType,
            aggregateType: event.aggregateType,
            aggregateId: event.aggregateId,
            tenantId: event.tenantId,
            branchId: event.branchId ?? '',
          },
        },
      ],
    });
  }
}
