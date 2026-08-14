import {
  Injectable,
  Logger,
  Optional,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import {
  Kafka,
  logLevel,
  type Consumer,
  type EachMessagePayload,
  type KafkaMessage,
  type Producer,
  type SASLOptions,
} from 'kafkajs';
import { kafkaBrokers } from '../config/runtime-flags';
import { TenantContextService } from '../database/tenant-context.service';
import { PrismaService } from '../database/prisma.service';
import type { ConsumableIntegrationEvent } from './domain-events.types';
import { partitionKeyForEvent, topicForEvent } from './event-topics';
import {
  InboxEnvelopeConflictError,
  InboxForeignKeyViolationError,
  InboxService,
  InvalidInboxDeliveryError,
} from './inbox.service';
import {
  KafkaInboxAttemptService,
  KafkaInboxDeliveryConflictError,
  type KafkaInboxAttemptKey,
} from './kafka-inbox-attempt.service';
import { RedisRealtimeEffectPublisher } from './redis-realtime-effect.publisher';

const TOPIC_PATTERN = /^[A-Za-z0-9._-]{1,249}$/;
const CONSUMER_PATTERN = /^[a-z][a-z0-9._-]{2,127}$/;
const EVENT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,191}$/;

export type KafkaInboxConsumerStatus = {
  enabled: boolean;
  state: 'disabled' | 'connecting' | 'up' | 'down' | 'closing';
  groupId: string | null;
  topics: readonly string[];
  lastDeliveredAt: string | null;
  lastCommittedAt: string | null;
  lastQuarantinedAt: string | null;
  lastErrorAt: string | null;
};

@Injectable()
export class KafkaInboxConsumerService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(KafkaInboxConsumerService.name);
  private consumer: Consumer | null = null;
  private deadLetterProducer: Producer | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private run: Promise<void> | null = null;
  private fatalRestartScheduled = false;
  private state: KafkaInboxConsumerStatus['state'] = 'disabled';
  private groupId: string | null = null;
  private topics: readonly string[] = [];
  private dlqTopic: string | null = null;
  private lastDeliveredAt: string | null = null;
  private lastCommittedAt: string | null = null;
  private lastQuarantinedAt: string | null = null;
  private lastErrorAt: string | null = null;
  /** Falhas consecutivas por topico:particao, para o backoff do park. */
  private readonly parkStreaks = new Map<string, number>();

  constructor(
    private readonly config: ConfigService,
    private readonly inbox: InboxService,
    private readonly attempts: KafkaInboxAttemptService,
    private readonly realtime: RedisRealtimeEffectPublisher,
    private readonly tenantContext: TenantContextService,
    @Optional() private readonly prisma?: PrismaService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.enabled()) return;
    this.state = 'connecting';
    const brokers = kafkaBrokers(this.config);
    if (brokers.length === 0) {
      throw new Error('KAFKA_CONSUMER_ENABLED=true exige KAFKA_BROKERS.');
    }
    // O publisher conecta em onModuleInit e este hook roda depois, mas o
    // 'ready' do ioredis pode chegar instantes apos o connect() e o Redis
    // costuma piscar exatamente no boot. Comecar a consumir antes do publisher
    // pronto transformava cada efeito realtime em excecao dentro do
    // eachMessage (billing.v1 p2 offset 46). Espera limitada e fail-closed:
    // sem publisher dentro do prazo, o boot falha como antes.
    try {
      await this.realtime.whenReady(
        this.number('KAFKA_CONSUMER_REALTIME_READY_TIMEOUT_MS', 10_000),
      );
    } catch {
      throw new Error('Kafka consumer requires the realtime Redis publisher.');
    }

    this.groupId = this.raw(
      'KAFKA_CONSUMER_GROUP_ID',
      'restaurant-os.realtime-v1',
    ).toLowerCase();
    if (!CONSUMER_PATTERN.test(this.groupId)) {
      throw new Error('KAFKA_CONSUMER_GROUP_ID invalido.');
    }
    this.topics = this.raw('KAFKA_CONSUMER_TOPICS')
      .split(',')
      .map((topic) => topic.trim())
      .filter(Boolean);
    if (
      this.topics.length === 0 ||
      this.topics.some((topic) => !TOPIC_PATTERN.test(topic))
    ) {
      throw new Error('KAFKA_CONSUMER_TOPICS deve ser uma allowlist valida.');
    }
    this.dlqTopic = this.raw('KAFKA_CONSUMER_DLQ_TOPIC');
    if (
      !TOPIC_PATTERN.test(this.dlqTopic) ||
      this.topics.includes(this.dlqTopic)
    ) {
      throw new Error('KAFKA_CONSUMER_DLQ_TOPIC deve ser valido e distinto.');
    }

    const kafka = new Kafka({
      clientId: this.raw('KAFKA_CONSUMER_CLIENT_ID', 'restaurant-os-consumer'),
      brokers,
      ssl: this.kafkaTls(),
      sasl: this.kafkaSasl(),
      connectionTimeout: this.number('KAFKA_CONNECTION_TIMEOUT_MS', 5_000),
      requestTimeout: this.number('KAFKA_REQUEST_TIMEOUT_MS', 15_000),
      retry: {
        initialRetryTime: this.number('KAFKA_RETRY_INITIAL_MS', 300),
        maxRetryTime: this.number('KAFKA_RETRY_MAX_MS', 3_000),
        retries: this.number('KAFKA_RETRY_COUNT', 5),
      },
      logLevel: logLevel.WARN,
    });
    const consumer = kafka.consumer({
      groupId: this.groupId,
      allowAutoTopicCreation: false,
      sessionTimeout: this.number('KAFKA_CONSUMER_SESSION_TIMEOUT_MS', 30_000),
      heartbeatInterval: this.number(
        'KAFKA_CONSUMER_HEARTBEAT_INTERVAL_MS',
        3_000,
      ),
      maxBytesPerPartition: this.number('KAFKA_MAX_MESSAGE_BYTES', 1_048_576),
      retry: {
        initialRetryTime: this.number('KAFKA_RETRY_INITIAL_MS', 300),
        maxRetryTime: this.number('KAFKA_RETRY_MAX_MS', 3_000),
        retries: this.number('KAFKA_RETRY_COUNT', 5),
      },
    });
    const deadLetterProducer = kafka.producer({
      allowAutoTopicCreation: false,
      idempotent: true,
      maxInFlightRequests: 1,
      retry: {
        initialRetryTime: this.number('KAFKA_RETRY_INITIAL_MS', 300),
        maxRetryTime: this.number('KAFKA_RETRY_MAX_MS', 3_000),
        retries: this.number('KAFKA_RETRY_COUNT', 5),
      },
    });
    this.consumer = consumer;
    this.deadLetterProducer = deadLetterProducer;
    await deadLetterProducer.connect();
    try {
      await consumer.connect();
      for (const topic of this.topics) {
        await consumer.subscribe({
          topic,
          fromBeginning:
            this.raw('KAFKA_CONSUMER_FROM_BEGINNING', 'false') === 'true',
        });
      }
    } catch (error) {
      this.consumer = null;
      this.deadLetterProducer = null;
      await Promise.allSettled([
        consumer.disconnect(),
        deadLetterProducer.disconnect(),
      ]);
      throw error;
    }
    this.state = 'up';
    await this.writeHeartbeat();
    this.startHeartbeat();
    this.run = consumer
      .run({
        autoCommit: false,
        partitionsConsumedConcurrently: this.number(
          'KAFKA_CONSUMER_PARTITIONS_CONCURRENTLY',
          1,
        ),
        eachMessage: (delivery) => this.deliver(delivery),
      })
      .catch((error: unknown) => {
        this.state = 'down';
        this.lastErrorAt = new Date().toISOString();
        this.logError('kafka_inbox_consumer_stopped', error);
        this.scheduleFatalRestart();
      });
    this.logger.log(
      JSON.stringify({
        event: 'kafka_inbox_consumer_connected',
        topicCount: this.topics.length,
      }),
    );
  }

  async onModuleDestroy(): Promise<void> {
    this.state = this.enabled() ? 'closing' : 'disabled';
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
    const consumer = this.consumer;
    const deadLetterProducer = this.deadLetterProducer;
    this.consumer = null;
    this.deadLetterProducer = null;
    if (consumer) await consumer.disconnect();
    if (this.run) await Promise.allSettled([this.run]);
    this.run = null;
    if (deadLetterProducer) await deadLetterProducer.disconnect();
  }

  status(): KafkaInboxConsumerStatus {
    return {
      enabled: this.enabled(),
      state: this.state,
      groupId: this.groupId,
      topics: [...this.topics],
      lastDeliveredAt: this.lastDeliveredAt,
      lastCommittedAt: this.lastCommittedAt,
      lastQuarantinedAt: this.lastQuarantinedAt,
      lastErrorAt: this.lastErrorAt,
    };
  }

  /**
   * JOB-01: nenhuma excecao pode escapar do eachMessage. Antes deste guard, a
   * falha derrubava o runner do KafkaJS, o processo saia com status 1 e a
   * restart policy reentregava o MESMO offset — com uma causa deterministica
   * (o 23514 de orders.v1 p1 offset 127) isso virou crash-loop ate CRASHED no
   * deployment ade5742. O contrato fail-closed nao muda: a falha NAO avanca o
   * offset; a particao volta (seek) para a mesma posicao e espera com backoff
   * ate a dependencia sarar, com o processo vivo para as demais particoes,
   * para o healthcheck e para um shutdown limpo.
   */
  private async deliver(delivery: EachMessagePayload): Promise<void> {
    const parkKey = `${delivery.topic}:${delivery.partition}`;
    try {
      await this.consume(
        delivery.topic,
        delivery.partition,
        delivery.message,
        () => delivery.heartbeat(),
      );
      this.parkStreaks.delete(parkKey);
    } catch {
      // O consume ja registrou kafka_inbox_delivery_failed com tipo/codigo.
      await this.parkDelivery(delivery);
    }
  }

  private async parkDelivery(delivery: EachMessagePayload): Promise<void> {
    const parkKey = `${delivery.topic}:${delivery.partition}`;
    const streak = (this.parkStreaks.get(parkKey) ?? 0) + 1;
    this.parkStreaks.set(parkKey, streak);
    const initialMs = this.number(
      'KAFKA_CONSUMER_PARK_BACKOFF_INITIAL_MS',
      1_000,
    );
    const maximumMs = this.number('KAFKA_CONSUMER_PARK_BACKOFF_MAX_MS', 30_000);
    const backoffMs = Math.min(
      initialMs * 2 ** Math.min(streak - 1, 16),
      maximumMs,
    );
    this.logger.warn(
      JSON.stringify({
        event: 'kafka_inbox_delivery_parked',
        sourceTopic: delivery.topic,
        sourcePartition: delivery.partition,
        sourceOffset: delivery.message.offset,
        consecutiveFailures: streak,
        backoffMs,
      }),
    );
    await this.sleepKeepingSessionAlive(backoffMs, () => delivery.heartbeat());
    const consumer = this.consumer;
    // Shutdown em andamento: o offset parked nunca foi commitado, entao o
    // proximo boot retoma exatamente nesta posicao.
    if (!consumer) return;
    try {
      consumer.seek({
        topic: delivery.topic,
        partition: delivery.partition,
        offset: delivery.message.offset,
      });
    } catch (seekError) {
      // Sem o seek o runner processaria offsets posteriores da particao sem
      // este resolvido. Restart controlado (comportamento antigo) e preferivel
      // a furar a ordem fail-closed; na pratica seek() so falha com o consumer
      // ja parado, e ai o restart e inofensivo.
      this.logError('kafka_inbox_park_seek_failed', seekError);
      this.state = 'down';
      this.scheduleFatalRestart();
    }
  }

  /** Segura o eachMessage aberto sem deixar a sessao do grupo expirar. */
  private async sleepKeepingSessionAlive(
    durationMs: number,
    heartbeat: () => Promise<void>,
  ): Promise<void> {
    const intervalMs = Math.max(
      50,
      Math.min(
        this.number('KAFKA_CONSUMER_HEARTBEAT_INTERVAL_MS', 3_000),
        durationMs,
      ),
    );
    const deadline = Date.now() + durationMs;
    for (;;) {
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0 || !this.consumer) return;
      await new Promise((resolve) =>
        setTimeout(resolve, Math.min(intervalMs, remainingMs)),
      );
      try {
        await heartbeat();
      } catch {
        // Rebalance ou desconexao encerram o backoff mais cedo; o runner e o
        // coordinator decidem o destino da particao.
        return;
      }
    }
  }

  private async consume(
    topic: string,
    partition: number,
    message: KafkaMessage,
    heartbeat: () => Promise<void>,
  ): Promise<void> {
    const consumer = this.consumer;
    const groupId = this.groupId;
    if (!consumer || !groupId) throw new Error('Kafka consumer not ready.');

    try {
      let event: ConsumableIntegrationEvent;
      let partitionKey: string;
      try {
        event = parseKafkaIntegrationEvent(
          message.value,
          this.number('KAFKA_MAX_MESSAGE_BYTES', 1_048_576),
        );
        partitionKey = parseKafkaPartitionKey(message.key);
        assertKafkaRouting(topic, partitionKey, event);
      } catch (validationError) {
        await this.publishDeadLetter(
          buildKafkaValidationDeadLetter({
            topic,
            partition,
            offset: message.offset,
            value: message.value,
            key: message.key,
            error: validationError,
          }),
        );
        await this.acknowledgeQuarantine(
          consumer,
          topic,
          partition,
          message.offset,
          heartbeat,
        );
        return;
      }
      await this.assertScopeOwnership(event);
      await this.tenantContext.runWithTenantScope(
        {
          tenantId: event.tenantId,
          branchId: event.branchId,
          source: 'kafka',
        },
        async () => {
          this.lastDeliveredAt = new Date().toISOString();
          await heartbeat();

          const attemptKey: KafkaInboxAttemptKey = {
            tenantId: event.tenantId,
            branchId: event.branchId,
            consumer: groupId,
            topic,
            partition,
            offset: message.offset,
            deliveryFingerprint: kafkaDeliveryFingerprint({
              topic,
              partition,
              offset: message.offset,
              value: message.value,
              key: message.key,
            }),
          };
          const previousAttempt =
            await this.attempts.inspectDelivery(attemptKey);
          if (previousAttempt && !previousAttempt.matchesDelivery) {
            const conflict = new KafkaInboxDeliveryConflictError({
              tenantId: previousAttempt.existingKey.tenantId,
              branchId: previousAttempt.existingKey.branchId,
              deliveryFingerprint:
                previousAttempt.existingKey.deliveryFingerprint,
            });
            const deadLetter = buildKafkaValidationDeadLetter({
              topic,
              partition,
              offset: message.offset,
              value: message.value,
              key: message.key,
              error: conflict,
              classification: 'inbox-position-conflict',
            });
            await this.attempts.publishAndMarkQuarantined(
              previousAttempt.existingKey,
              () => this.publishDeadLetter(deadLetter),
              { publishIfAlreadyQuarantined: true },
            );
            await this.acknowledgeQuarantine(
              consumer,
              topic,
              partition,
              message.offset,
              heartbeat,
            );
            return;
          }
          if (previousAttempt?.status === 'QUARANTINED') {
            this.logger.warn(
              JSON.stringify({
                event: 'kafka_inbox_quarantined_redelivery_short_circuited',
                sourceTopic: topic,
                sourcePartition: partition,
                sourceOffset: message.offset,
                deliveryFingerprint: attemptKey.deliveryFingerprint,
                attemptCount: previousAttempt.attemptCount,
              }),
            );
            await this.acknowledgeQuarantine(
              consumer,
              topic,
              partition,
              message.offset,
              heartbeat,
            );
            return;
          }

          // A receipt e o handler sao confirmados na mesma transacao
          // PostgreSQL; o hint realtime acontece depois do commit e e
          // best-effort (veja o publish adiante).
          try {
            await this.inbox.process(
              { consumer: groupId, topic, partitionKey, event },
              () => Promise.resolve({ accepted: true }),
            );
          } catch (inboxError) {
            const disposition = classifyInboxProcessingError(inboxError);
            if (disposition === 'transient') throw inboxError;

            if (disposition === 'permanent') {
              await this.publishDeadLetter(
                buildKafkaValidationDeadLetter({
                  topic,
                  partition,
                  offset: message.offset,
                  value: message.value,
                  key: message.key,
                  error: inboxError,
                  classification: 'inbox-permanent',
                }),
              );
              await this.acknowledgeQuarantine(
                consumer,
                topic,
                partition,
                message.offset,
                heartbeat,
              );
              return;
            }

            const deadLetter = buildKafkaValidationDeadLetter({
              topic,
              partition,
              offset: message.offset,
              value: message.value,
              key: message.key,
              error: inboxError,
              classification: 'inbox-attempts-exhausted',
            });
            let attempt: Awaited<
              ReturnType<KafkaInboxAttemptService['recordFailure']>
            >;
            try {
              attempt = await this.attempts.recordFailure({
                ...attemptKey,
                errorFingerprint: deadLetter.reasonFingerprint,
              });
            } catch (attemptError) {
              if (!(attemptError instanceof KafkaInboxDeliveryConflictError)) {
                throw attemptError;
              }
              const existingKey: KafkaInboxAttemptKey = {
                ...attemptKey,
                tenantId: attemptError.existing.tenantId,
                branchId: attemptError.existing.branchId,
                deliveryFingerprint: attemptError.existing.deliveryFingerprint,
              };
              await this.attempts.publishAndMarkQuarantined(
                existingKey,
                () =>
                  this.publishDeadLetter({
                    ...deadLetter,
                    classification: 'inbox-position-conflict',
                  }),
                { publishIfAlreadyQuarantined: true },
              );
              await this.acknowledgeQuarantine(
                consumer,
                topic,
                partition,
                message.offset,
                heartbeat,
              );
              return;
            }

            if (attempt.status === 'QUARANTINED') {
              await this.acknowledgeQuarantine(
                consumer,
                topic,
                partition,
                message.offset,
                heartbeat,
              );
              return;
            }
            const attemptLimit = this.number(
              'KAFKA_CONSUMER_UNKNOWN_FAILURE_LIMIT',
              3,
            );
            if (attempt.attemptCount < attemptLimit) throw inboxError;

            await this.attempts.publishAndMarkQuarantined(attemptKey, () =>
              this.publishDeadLetter({
                ...deadLetter,
                attemptCount: attempt.attemptCount,
              }),
            );
            await this.acknowledgeQuarantine(
              consumer,
              topic,
              partition,
              message.offset,
              heartbeat,
            );
            return;
          }
          if (previousAttempt?.status === 'RETRYING') {
            await this.attempts.clearMatchingRetryingAfterInboxSuccess(
              attemptKey,
            );
          }
          // Efeito realtime best-effort DEPOIS do commit duravel da Inbox: o
          // front ressincroniza (resync) ao reconectar, entao um hint perdido
          // nao corrompe estado. Ja uma excecao aqui mataria o eachMessage —
          // e, antes do guard do deliver, o processo inteiro: foi o crash de
          // billing.v1 p2 offset 46, com o publisher Redis ainda alcancando o
          // 'ready' logo apos o boot e desconectado durante o SIGTERM.
          // Degrada com evento estruturado e confirma o offset mesmo assim.
          try {
            await this.realtime.publishIntegrationInvalidation(event);
          } catch (realtimeError) {
            this.logError('kafka_realtime_effect_degraded', realtimeError);
          }
          await this.commit(consumer, topic, partition, message.offset);
          this.lastCommittedAt = new Date().toISOString();
          await Promise.all([heartbeat(), this.writeHeartbeat()]);
        },
      );
    } catch (error) {
      this.lastErrorAt = new Date().toISOString();
      this.logError('kafka_inbox_delivery_failed', error);
      throw error;
    }
  }

  private async assertScopeOwnership(event: ConsumableIntegrationEvent) {
    if (!this.prisma) {
      if (this.tenantContext.guardDescriptor().mode === 'canary') {
        throw new Error('TENANT_GUARD_KAFKA_SCOPE_VALIDATOR_REQUIRED');
      }
      return;
    }
    const owned = await this.tenantContext.runWithSystemScope(
      {
        name: 'kafka-envelope-routing',
        owner: 'KafkaInboxConsumerService.assertScopeOwnership',
        reason:
          'Validar tenant e filial do envelope Kafka antes do TenantScope',
      },
      async () => {
        if (event.branchId) {
          return Boolean(
            await this.prisma!.branch.findFirst({
              where: { id: event.branchId, tenantId: event.tenantId },
              select: { id: true },
            }),
          );
        }
        return Boolean(
          await this.prisma!.tenant.findUnique({
            where: { id: event.tenantId },
            select: { id: true },
          }),
        );
      },
    );
    if (!owned) throw new Error('KAFKA_TENANT_BRANCH_OWNERSHIP_INVALID');
  }

  private async publishDeadLetter(
    deadLetter: KafkaValidationDeadLetter,
  ): Promise<void> {
    const producer = this.deadLetterProducer;
    const dlqTopic = this.dlqTopic;
    if (!producer || !dlqTopic) {
      throw new Error('Kafka dead-letter producer is not ready.');
    }
    await producer.send({
      topic: dlqTopic,
      acks: -1,
      messages: [
        {
          key: deadLetter.deliveryFingerprint,
          value: JSON.stringify(deadLetter),
        },
      ],
    });
    this.logger.warn(
      JSON.stringify({
        event: 'kafka_inbox_delivery_quarantined',
        classification: deadLetter.classification,
        sourceTopic: deadLetter.source.topic,
        sourcePartition: deadLetter.source.partition,
        deliveryFingerprint: deadLetter.deliveryFingerprint,
        ...(deadLetter.attemptCount === undefined
          ? {}
          : { attemptCount: deadLetter.attemptCount }),
      }),
    );
  }

  private async acknowledgeQuarantine(
    consumer: Consumer,
    topic: string,
    partition: number,
    offset: string,
    heartbeat: () => Promise<void>,
  ): Promise<void> {
    await this.commit(consumer, topic, partition, offset);
    this.lastQuarantinedAt = new Date().toISOString();
    this.lastCommittedAt = this.lastQuarantinedAt;
    await Promise.all([heartbeat(), this.writeHeartbeat()]);
  }

  private async commit(
    consumer: Consumer,
    topic: string,
    partition: number,
    offset: string,
  ): Promise<void> {
    await consumer.commitOffsets([
      {
        topic,
        partition,
        offset: (BigInt(offset) + 1n).toString(),
      },
    ]);
  }

  private startHeartbeat(): void {
    const ttlMs = this.number('KAFKA_CONSUMER_HEARTBEAT_TTL_MS', 15_000);
    this.heartbeatTimer = setInterval(
      () => void this.writeHeartbeat().catch(() => undefined),
      Math.max(1_000, Math.floor(ttlMs / 3)),
    );
    this.heartbeatTimer.unref?.();
  }

  private scheduleFatalRestart(): void {
    if (this.fatalRestartScheduled) return;
    this.fatalRestartScheduled = true;
    scheduleFatalWorkerRestart();
  }

  private async writeHeartbeat(): Promise<void> {
    if (!this.groupId) return;
    const ttlMs = this.number('KAFKA_CONSUMER_HEARTBEAT_TTL_MS', 15_000);
    const prefix = this.raw('BACKGROUND_JOBS_QUEUE_PREFIX', 'restaurant-os');
    try {
      await this.realtime.writeHeartbeat(
        `${prefix}:ops:kafka-consumer-v1:${this.groupId}`,
        ttlMs,
      );
    } catch (error) {
      // Heartbeat operacional e best-effort: a chave expira sozinha por TTL e
      // a ausencia dela ja e o sinal de degradacao para o ops. Um blip do
      // Redis nao pode competir com o consumo nem derrubar o worker.
      this.logError('kafka_consumer_heartbeat_degraded', error);
    }
  }

  private enabled(): boolean {
    return this.raw('KAFKA_CONSUMER_ENABLED', 'false') === 'true';
  }

  private kafkaTls() {
    if (this.raw('KAFKA_SSL', 'false') !== 'true') return false;
    const ca = this.raw('KAFKA_SSL_CA');
    const cert = this.raw('KAFKA_SSL_CERT');
    const key = this.raw('KAFKA_SSL_KEY');
    return {
      rejectUnauthorized: true,
      ...(ca ? { ca: [ca] } : {}),
      ...(cert && key ? { cert, key } : {}),
    };
  }

  private kafkaSasl(): SASLOptions | undefined {
    const mechanism = this.raw('KAFKA_SASL_MECHANISM') as
      'plain' | 'scram-sha-256' | 'scram-sha-512' | '';
    if (!mechanism) return undefined;
    return {
      mechanism,
      username: this.raw('KAFKA_SASL_USERNAME'),
      password: this.raw('KAFKA_SASL_PASSWORD'),
    };
  }

  private number(key: string, fallback: number): number {
    const value = Number(this.config.get<number | string>(key) ?? fallback);
    return Number.isSafeInteger(value) && value > 0 ? value : fallback;
  }

  private raw(key: string, fallback = ''): string {
    const value = this.config.get<string>(key) ?? process.env[key] ?? fallback;
    return typeof value === 'string' ? value.trim() : fallback;
  }

  private logError(event: string, error: unknown): void {
    const candidate = error as { name?: unknown; code?: unknown };
    this.logger.error(
      JSON.stringify({
        event,
        errorType:
          typeof candidate?.name === 'string'
            ? candidate.name.slice(0, 64)
            : 'Error',
        ...(typeof candidate?.code === 'string'
          ? {
              errorCode: candidate.code
                .replace(/[^A-Za-z0-9_-]/g, '')
                .slice(0, 32),
            }
          : {}),
      }),
    );
  }
}

export function parseKafkaIntegrationEvent(
  value: Buffer | null,
  maximumBytes = 1_048_576,
): ConsumableIntegrationEvent {
  if (!value || value.byteLength === 0 || value.byteLength > maximumBytes) {
    throw new Error('Kafka integration envelope size is invalid.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(value.toString('utf8')) as unknown;
  } catch {
    throw new Error('Kafka integration envelope is not valid JSON.');
  }
  if (!isPlainObject(parsed)) {
    throw new Error('Kafka integration envelope must be an object.');
  }
  text(parsed.id, EVENT_ID_PATTERN);
  text(parsed.tenantId);
  if (parsed.branchId !== null) text(parsed.branchId);
  text(parsed.eventType);
  text(parsed.aggregateType);
  text(parsed.aggregateId);
  if (
    !Number.isSafeInteger(parsed.eventVersion) ||
    Number(parsed.eventVersion) <= 0
  ) {
    throw new Error('Kafka integration event version is invalid.');
  }
  text(parsed.createdAt);
  if (!Number.isFinite(Date.parse(parsed.createdAt))) {
    throw new Error('Kafka integration createdAt is invalid.');
  }
  if (parsed.deliveryId !== undefined)
    text(parsed.deliveryId, EVENT_ID_PATTERN);
  if (
    parsed.identityVersion !== undefined &&
    parsed.identityVersion !== 'event-store-v1' &&
    parsed.identityVersion !== 'delivery-v1'
  ) {
    throw new Error('Kafka integration identityVersion is invalid.');
  }
  if (parsed.envelopeVersion !== undefined && parsed.envelopeVersion !== 2) {
    throw new Error('Kafka integration envelopeVersion is unsupported.');
  }
  if (!('payload' in parsed) || !('metadata' in parsed)) {
    throw new Error('Kafka integration payload or metadata is missing.');
  }

  return parsed as unknown as ConsumableIntegrationEvent;
}

export function parseKafkaPartitionKey(key: Buffer | null): string {
  if (!key || key.byteLength === 0 || key.byteLength > 512) {
    throw new Error('Kafka partition key is invalid.');
  }
  let decoded: string;
  try {
    decoded = new TextDecoder('utf-8', { fatal: true }).decode(key);
  } catch {
    throw new Error('Kafka partition key is not valid UTF-8.');
  }
  text(decoded);
  return decoded;
}

export function assertKafkaRouting(
  topic: string,
  partitionKey: string,
  event: ConsumableIntegrationEvent,
): void {
  const expectedTopic = topicForEvent(event.eventType, event.aggregateType);
  const expectedPartitionKey = partitionKeyForEvent({
    tenantId: event.tenantId,
    branchId: event.branchId,
    aggregateType: event.aggregateType,
    aggregateId: event.aggregateId,
  });
  if (topic !== expectedTopic || partitionKey !== expectedPartitionKey) {
    throw new Error('Kafka integration routing is invalid.');
  }
}

export type KafkaValidationDeadLetter = {
  schemaVersion: 1;
  classification:
    | 'invalid-delivery'
    | 'inbox-permanent'
    | 'inbox-attempts-exhausted'
    | 'inbox-position-conflict';
  deliveryFingerprint: string;
  source: {
    topic: string;
    partition: number;
    offset: string;
  };
  value: {
    present: boolean;
    byteLength: number;
    sha256: string;
  };
  key: {
    present: boolean;
    byteLength: number;
    sha256: string;
  };
  reasonFingerprint: string;
  attemptCount?: number;
};

/**
 * Envelope deliberadamente sem payload, key, headers ou mensagem de erro.
 * Os hashes permitem correlacao/deduplicacao operacional sem replicar PII para
 * a quarentena. A identidade e estavel entre redeliveries do mesmo offset.
 */
export function buildKafkaValidationDeadLetter(input: {
  topic: string;
  partition: number;
  offset: string;
  value: Buffer | null;
  key: Buffer | null;
  error: unknown;
  classification?: KafkaValidationDeadLetter['classification'];
  attemptCount?: number;
}): KafkaValidationDeadLetter {
  const value = input.value ?? Buffer.alloc(0);
  const key = input.key ?? Buffer.alloc(0);
  const valueFingerprint = sha256(value);
  const keyFingerprint = sha256(key);
  const candidate = input.error as { name?: unknown; message?: unknown };
  const errorName =
    typeof candidate?.name === 'string' ? candidate.name.slice(0, 64) : 'Error';
  const errorMessage =
    typeof candidate?.message === 'string'
      ? candidate.message.slice(0, 256)
      : 'unknown';
  return {
    schemaVersion: 1,
    classification: input.classification ?? 'invalid-delivery',
    deliveryFingerprint: kafkaDeliveryFingerprint(input),
    source: {
      topic: input.topic,
      partition: input.partition,
      offset: input.offset,
    },
    value: {
      present: input.value !== null,
      byteLength: value.byteLength,
      sha256: valueFingerprint,
    },
    key: {
      present: input.key !== null,
      byteLength: key.byteLength,
      sha256: keyFingerprint,
    },
    reasonFingerprint: sha256(`${errorName}\u0000${errorMessage}`),
    ...(input.attemptCount === undefined
      ? {}
      : { attemptCount: input.attemptCount }),
  };
}

export function kafkaDeliveryFingerprint(input: {
  topic: string;
  partition: number;
  offset: string;
  value: Buffer | null;
  key: Buffer | null;
}): string {
  return sha256(
    [
      input.topic,
      input.partition,
      input.offset,
      sha256(input.value ?? Buffer.alloc(0)),
      sha256(input.key ?? Buffer.alloc(0)),
    ].join('\u0000'),
  );
}

export type InboxErrorDisposition = 'permanent' | 'transient' | 'unknown';

const TRANSIENT_ERROR_CODES = new Set([
  'P1000',
  'P1001',
  'P1002',
  'P1003',
  'P1008',
  'P1017',
  'P2024',
  'P2028',
  'P2034',
  'P2037',
  '40001',
  '40P01',
  '55P03',
  '57014',
  '57P01',
  '57P02',
  '57P03',
  '53300',
  '53400',
  '58030',
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'EPIPE',
]);

const TRANSIENT_ERROR_NAMES = new Set([
  'PrismaClientInitializationError',
  'PrismaClientRustPanicError',
]);

/** Classifica somente erros originados por Inbox; Redis/Kafka ficam fora. */
export function classifyInboxProcessingError(
  error: unknown,
): InboxErrorDisposition {
  if (
    error instanceof InvalidInboxDeliveryError ||
    error instanceof InboxEnvelopeConflictError ||
    error instanceof InboxForeignKeyViolationError
  ) {
    return 'permanent';
  }

  let candidate: unknown = error;
  for (let depth = 0; depth < 4 && candidate; depth += 1) {
    if (typeof candidate !== 'object') break;
    const record = candidate as {
      code?: unknown;
      name?: unknown;
      cause?: unknown;
    };
    const code = typeof record.code === 'string' ? record.code : '';
    const name = typeof record.name === 'string' ? record.name : '';
    if (
      TRANSIENT_ERROR_CODES.has(code) ||
      /^08[A-Z0-9]{3}$/.test(code) ||
      TRANSIENT_ERROR_NAMES.has(name)
    ) {
      return 'transient';
    }
    candidate = record.cause;
  }
  return 'unknown';
}

function sha256(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

function text(value: unknown, pattern?: RegExp): asserts value is string {
  if (
    typeof value !== 'string' ||
    value.length < 1 ||
    value.length > 512 ||
    value.trim() !== value ||
    (pattern ? !pattern.test(value) : hasControlCharacter(value))
  ) {
    throw new Error('Kafka integration text field is invalid.');
  }
}

function hasControlCharacter(value: string): boolean {
  return [...value].some((character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    return codePoint <= 31 || codePoint === 127;
  });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Reflect.getPrototypeOf(value) === Object.prototype,
  );
}

type FatalWorkerProcess = {
  pid: number;
  exitCode?: string | number | null;
  kill(pid: number, signal: 'SIGTERM'): unknown;
};

/** Falha de consumer.run e fatal: sai com codigo 1 para a restart policy. */
export function scheduleFatalWorkerRestart(
  target: FatalWorkerProcess = process,
): NodeJS.Immediate {
  target.exitCode = 1;
  const scheduled = setImmediate(() => target.kill(target.pid, 'SIGTERM'));
  scheduled.unref?.();
  return scheduled;
}
