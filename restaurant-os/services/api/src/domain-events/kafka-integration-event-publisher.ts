import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  SpanKind,
  SpanStatusCode,
  context as otelContext,
  trace as otelTrace,
} from '@opentelemetry/api';
import {
  Kafka,
  logLevel,
  Partitioners,
  type Producer,
  type SASLOptions,
} from 'kafkajs';
import {
  kafkaBrokers,
  shouldConnectOutboxPublisher,
  shouldUseKafka,
} from '../config/runtime-flags';
import type { PublishableOutboxEvent } from './domain-events.types';
import type { IntegrationEventPublisher } from './integration-event-publisher';
import {
  formatTraceparent,
  remoteParentContext,
  traceparentFromMetadata,
} from '../telemetry/trace-context';

@Injectable()
export class KafkaIntegrationEventPublisher
  implements IntegrationEventPublisher, OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(KafkaIntegrationEventPublisher.name);
  private readonly tracer = otelTrace.getTracer('restaurant-os-outbox');
  private producer: Producer | null = null;

  constructor(private readonly configService: ConfigService) {}

  async onModuleInit() {
    if (!shouldConnectOutboxPublisher(this.configService)) {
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
      ssl: this.kafkaTls(),
      sasl: this.kafkaSasl(),
      connectionTimeout: this.configService.get<number>(
        'KAFKA_CONNECTION_TIMEOUT_MS',
        5_000,
      ),
      requestTimeout: this.configService.get<number>(
        'KAFKA_REQUEST_TIMEOUT_MS',
        15_000,
      ),
      retry: {
        initialRetryTime: this.configService.get<number>(
          'KAFKA_RETRY_INITIAL_MS',
          300,
        ),
        maxRetryTime: this.configService.get<number>(
          'KAFKA_RETRY_MAX_MS',
          3_000,
        ),
        retries: this.configService.get<number>('KAFKA_RETRY_COUNT', 5),
      },
      logLevel: logLevel.WARN,
    });

    this.producer = kafka.producer({
      createPartitioner: Partitioners.DefaultPartitioner,
      allowAutoTopicCreation:
        this.configService.get<string>(
          'KAFKA_ALLOW_AUTO_TOPIC_CREATION',
          'false',
        ) === 'true',
      idempotent:
        this.configService.get<string>('KAFKA_IDEMPOTENT', 'false') === 'true',
      maxInFlightRequests: 5,
      retry: {
        initialRetryTime: this.configService.get<number>(
          'KAFKA_RETRY_INITIAL_MS',
          300,
        ),
        maxRetryTime: this.configService.get<number>(
          'KAFKA_RETRY_MAX_MS',
          3_000,
        ),
        retries: this.configService.get<number>('KAFKA_RETRY_COUNT', 5),
      },
    });
    await this.producer.connect();
    this.logger.log(
      `Kafka publisher connected brokerCount=${brokers.length} tls=${this.configService.get<string>('KAFKA_SSL', 'false') === 'true'}`,
    );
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

    const producer = this.producer;
    if (!producer) {
      throw new Error('Kafka publisher is enabled but not connected.');
    }

    const traceparent = traceparentFromMetadata(event.metadata);
    const parentContext = remoteParentContext(traceparent);
    const identity = integrationEventIdentity(event);
    const value = JSON.stringify({
      envelopeVersion: 2,
      id: identity.eventId,
      deliveryId: event.id,
      identityVersion: identity.identityVersion,
      tenantId: event.tenantId,
      branchId: event.branchId,
      eventType: event.eventType,
      eventVersion: event.eventVersion,
      aggregateType: event.aggregateType,
      aggregateId: event.aggregateId,
      payload: event.payload,
      metadata: event.metadata,
      createdAt: event.createdAt.toISOString(),
    });
    const messageBytes = Buffer.byteLength(value, 'utf8');
    const maxMessageBytes = this.configService.get<number>(
      'KAFKA_MAX_MESSAGE_BYTES',
      1_048_576,
    );
    if (messageBytes > maxMessageBytes) {
      throw new Error('Kafka envelope exceeds the configured size limit.');
    }

    const publish = () =>
      this.tracer.startActiveSpan(
        'outbox.publish',
        { kind: SpanKind.PRODUCER },
        async (span) => {
          try {
            const producerTraceparent =
              formatTraceparent(span.spanContext()) ?? traceparent;
            await producer.send({
              topic: event.topic,
              acks: -1,
              timeout: this.configService.get<number>(
                'KAFKA_REQUEST_TIMEOUT_MS',
                15_000,
              ),
              messages: [
                {
                  key: event.partitionKey,
                  value,
                  headers: {
                    eventId: identity.eventId,
                    deliveryId: event.id,
                    eventType: event.eventType,
                    aggregateType: event.aggregateType,
                    aggregateId: event.aggregateId,
                    tenantId: event.tenantId,
                    branchId: event.branchId ?? '',
                    ...(producerTraceparent
                      ? { traceparent: producerTraceparent }
                      : {}),
                  },
                },
              ],
            });
            span.setStatus({ code: SpanStatusCode.OK });
          } catch (error) {
            span.setStatus({ code: SpanStatusCode.ERROR });
            throw error;
          } finally {
            span.end();
          }
        },
      );

    return parentContext ? otelContext.with(parentContext, publish) : publish();
  }

  private kafkaTls() {
    if (this.configService.get<string>('KAFKA_SSL', 'false') !== 'true') {
      return false;
    }

    const ca = this.configService.get<string>('KAFKA_SSL_CA', '').trim();
    const cert = this.configService.get<string>('KAFKA_SSL_CERT', '').trim();
    const key = this.configService.get<string>('KAFKA_SSL_KEY', '').trim();
    return {
      rejectUnauthorized: true,
      ...(ca ? { ca: [ca] } : {}),
      ...(cert && key ? { cert, key } : {}),
    };
  }

  private kafkaSasl(): SASLOptions | undefined {
    const mechanism = this.configService.get<
      'plain' | 'scram-sha-256' | 'scram-sha-512' | undefined
    >('KAFKA_SASL_MECHANISM');
    if (!mechanism) return undefined;

    return {
      mechanism,
      username: this.configService.getOrThrow<string>('KAFKA_SASL_USERNAME'),
      password: this.configService.getOrThrow<string>('KAFKA_SASL_PASSWORD'),
    };
  }
}

const EVENT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,191}$/;

export function integrationEventIdentity(event: PublishableOutboxEvent): {
  eventId: string;
  deliveryId: string;
  identityVersion: 'event-store-v1' | 'delivery-v1';
} {
  const metadata = event.metadata;
  if (
    metadata &&
    typeof metadata === 'object' &&
    !Array.isArray(metadata) &&
    typeof metadata.eventStoreEntryId === 'string' &&
    EVENT_ID_PATTERN.test(metadata.eventStoreEntryId)
  ) {
    return {
      eventId: metadata.eventStoreEntryId,
      deliveryId: event.id,
      identityVersion: 'event-store-v1',
    };
  }

  // Compatibilidade para rows antigos, anteriores ao vinculo EventStore ->
  // Outbox. O marcador explicito impede que o fallback seja confundido com o
  // contrato novo e permite medir/drenar o legado com seguranca.
  return {
    eventId: event.id,
    deliveryId: event.id,
    identityVersion: 'delivery-v1',
  };
}
