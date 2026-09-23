import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { connect as connectTcp, createServer } from 'node:net';
import { join } from 'node:path';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const API_DIRECTORY = fileURLToPath(new URL('../', import.meta.url));
const DIST_DIRECTORY = fileURLToPath(new URL('../dist/', import.meta.url));
const REQUIRED_BUILD_FILES = [
  'database/prisma.service.js',
  'database/tenant-context.service.js',
  'domain-events/domain-events.service.js',
  'domain-events/inbox.service.js',
  'domain-events/kafka-integration-event-publisher.js',
  'domain-events/kafka-inbox-consumer.service.js',
  'domain-events/outbox.service.js',
  'observability/metrics.service.js',
  'worker.js',
];
const LOCAL_DATABASE_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  'postgres',
]);
const SAFE_KAFKA_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  'kafka',
  'redpanda',
]);
const SAFE_REDIS_HOSTS = new Set(['localhost', '127.0.0.1', '::1', 'redis']);
const PHASE_TIMEOUT_MS = 30_000;
const MIGRATION_TIMEOUT_MS = 90_000;
const PROCESS_OUTPUT_LIMIT = 64 * 1024;

class ProofError extends Error {
  constructor(proofCode, proofDetails) {
    super('Outbox Kafka process proof failed');
    this.name = 'ProofError';
    this.proofCode = proofCode;
    this.proofDetails = proofDetails;
  }
}

const runId = randomUUID().replaceAll('-', '').slice(0, 24);
const disposableDatabase = `mawall_test_outbox_kafka_${runId}`;
const databaseSchema = 'public';
const topic = 'realtime.v1';
const deadLetterTopic = `mawall.inbox.dlq.${runId}`;
const consumerGroup = `mawall-outbox-proof-${runId}`;
const inboxConsumerGroup = `mawall-inbox-proof-${runId}`;
const deadLetterObserverGroup = `mawall-dlq-proof-${runId}`;
const redisNamespace = `mawall-kafka-proof-${runId}`;
const payloadSentinel = `OUTBOX_PAYLOAD_MUST_NOT_APPEAR_${runId}`;
const crashPayloadSentinel = `CRASH_PAYLOAD_MUST_NOT_APPEAR_${runId}`;
const poisonPayloadSentinel = `POISON_PAYLOAD_MUST_NOT_APPEAR_${runId}`;
const poisonKeySentinel = `POISON_KEY_MUST_NOT_APPEAR_${runId}`;
const transientPayloadSentinel = `TRANSIENT_PAYLOAD_MUST_NOT_APPEAR_${runId}`;
const traceId = nonZeroHex(16);
const spanId = nonZeroHex(8);
const producerSpanId = distinctNonZeroHex(8, spanId);
const traceparent = `00-${traceId}-${spanId}-01`;
const producerTraceparent = `00-${traceId}-${producerSpanId}-01`;

let stage = 'configuration';
const progressTimer =
  process.env.PROCESS_PROOF_PROGRESS === 'true'
    ? setInterval(() => {
        console.error(
          JSON.stringify({
            event: 'outbox_kafka_process_proof_progress',
            stage,
          }),
        );
      }, 5_000)
    : null;
progressTimer?.unref?.();
let failure = null;
let cleanupFailures = [];
let proofResult = null;
let adminDatabaseUrl;
let isolatedDatabaseUrl;
let adminClient;
let testClient;
let prisma;
let tenantContext;
let publisher;
let relay;
let relayOperation = null;
let kafkaAdmin;
let kafkaConsumer;
let kafkaConsumerRun;
let directProducer;
let deadLetterConsumer;
let deadLetterConsumerRun;
let redisSubscriber;
let redisClient;
let redisPublishGate;
let sourceTopicCreated = false;
let deadLetterTopicCreated = false;
let consumerGroupJoined = false;
let inboxConsumerGroupJoined = false;
let activeInboxWorker;
const inboxWorkers = [];
let inboxTableRenamed = false;
let databaseCreated = false;
let negativeTimerWarnings = 0;

process.on('warning', recordRuntimeWarning);

try {
  const baseDatabaseUrl = requiredDatabaseUrl();
  const brokers = requiredSafeKafkaBrokers();
  const kafkaSsl = requiredPlaintextKafka();
  const redisUrl = requiredSafeRedisUrl();
  assertBuildExists();

  adminDatabaseUrl = new URL(baseDatabaseUrl);
  adminDatabaseUrl.searchParams.delete('schema');
  adminDatabaseUrl.searchParams.delete('options');
  isolatedDatabaseUrl = new URL(adminDatabaseUrl);
  isolatedDatabaseUrl.pathname = `/${disposableDatabase}`;
  isolatedDatabaseUrl.searchParams.set('schema', databaseSchema);

  stage = 'runtime-imports';
  const dependencies = loadDependencies();
  const {
    Client,
    ConfigService,
    DomainEventsService,
    Kafka,
    KafkaIntegrationEventPublisher,
    OutboxService,
    PrismaService,
    Redis,
    TenantContextService,
    TraceFlags,
    kafkaLogLevel,
    otelTrace,
  } = dependencies;

  stage = 'database-create';
  adminClient = new Client({ connectionString: adminDatabaseUrl.toString() });
  await withTimeout(
    adminClient.connect(),
    PHASE_TIMEOUT_MS,
    'DATABASE_CONNECT_TIMEOUT',
  );
  await withTimeout(
    adminClient.query(`CREATE DATABASE "${disposableDatabase}"`),
    PHASE_TIMEOUT_MS,
    'DATABASE_CREATE_TIMEOUT',
  );
  databaseCreated = true;

  stage = 'database-migrations';
  await runPrismaMigrate(
    {
      ...process.env,
      NODE_ENV: 'test',
      TENANT_GUARD_MODE: 'enforce',
      DATABASE_URL: isolatedDatabaseUrl.toString(),
    },
    MIGRATION_TIMEOUT_MS,
  );

  testClient = new Client({ connectionString: isolatedDatabaseUrl.toString() });
  await withTimeout(
    testClient.connect(),
    PHASE_TIMEOUT_MS,
    'DATABASE_TEST_CLIENT_CONNECT_TIMEOUT',
  );

  const runtimeConfig = new ConfigService({
    NODE_ENV: 'test',
    TENANT_GUARD_MODE: 'enforce',
    DATABASE_URL: isolatedDatabaseUrl.toString(),
    DATABASE_POOL_SIZE: 2,
    BACKGROUND_JOBS_MODE: 'queue',
    BACKGROUND_JOBS_ROLE: 'worker',
    OUTBOX_RELAY_ENABLED: 'true',
    KAFKA_ENABLED: 'true',
    KAFKA_CLIENT_ID: `mawall-outbox-proof-publisher-${runId}`,
    KAFKA_BROKERS: brokers.join(','),
    KAFKA_SSL: String(kafkaSsl),
  });
  // Never inherit production SASL/TLS secrets or feature flags from the shell.
  // TEST_DATABASE_URL and the allowlisted brokers above are the only inputs.
  runtimeConfig.skipProcessEnv = true;

  stage = 'database-client';
  tenantContext = new TenantContextService();
  prisma = new PrismaService(runtimeConfig, tenantContext);
  await withTimeout(
    prisma.onModuleInit(),
    PHASE_TIMEOUT_MS,
    'PRISMA_CONNECT_TIMEOUT',
  );

  stage = 'database-scope';
  const [databaseScope] = await withFixtureSystemScope(
    () => prisma.$queryRaw`
    SELECT current_database() AS "database", current_schema() AS "schema"
  `,
  );
  invariant(
    databaseScope?.database === disposableDatabase &&
      databaseScope?.schema === databaseSchema,
    'DATABASE_TARGET_NOT_ISOLATED',
  );

  stage = 'kafka-admin';
  const kafka = new Kafka({
    clientId: `mawall-outbox-proof-control-${runId}`,
    brokers,
    ssl: kafkaSsl,
    logLevel: kafkaLogLevel.NOTHING,
    connectionTimeout: 5_000,
    requestTimeout: 10_000,
    retry: { initialRetryTime: 100, retries: 3 },
  });
  kafkaAdmin = kafka.admin();
  await withTimeout(
    kafkaAdmin.connect(),
    PHASE_TIMEOUT_MS,
    'KAFKA_ADMIN_CONNECT_TIMEOUT',
  );
  sourceTopicCreated = await withTimeout(
    kafkaAdmin.createTopics({
      waitForLeaders: true,
      timeout: 15_000,
      topics: [{ topic, numPartitions: 1, replicationFactor: 1 }],
    }),
    PHASE_TIMEOUT_MS,
    'KAFKA_SOURCE_TOPIC_CREATE_TIMEOUT',
  );
  deadLetterTopicCreated = await withTimeout(
    kafkaAdmin.createTopics({
      waitForLeaders: true,
      timeout: 15_000,
      topics: [
        { topic: deadLetterTopic, numPartitions: 1, replicationFactor: 1 },
      ],
    }),
    PHASE_TIMEOUT_MS,
    'KAFKA_DLQ_TOPIC_CREATE_TIMEOUT',
  );
  invariant(deadLetterTopicCreated, 'KAFKA_DLQ_TOPIC_NOT_CREATED');
  const sourceStartOffset = await topicHighOffset(kafkaAdmin, topic);
  invariant(
    (await topicPartitionCount(kafkaAdmin, topic)) === 1,
    'KAFKA_SOURCE_TOPIC_PARTITION_COUNT_INVALID',
  );

  stage = 'redis-observer';
  redisClient = new Redis(redisUrl.toString(), redisClientOptions());
  await withTimeout(
    redisClient.connect(),
    PHASE_TIMEOUT_MS,
    'REDIS_CONTROL_CONNECT_TIMEOUT',
  );
  invariant(
    (await withTimeout(
      redisClient.ping(),
      PHASE_TIMEOUT_MS,
      'REDIS_CONTROL_PING_TIMEOUT',
    )) === 'PONG',
    'REDIS_CONTROL_PING_INVALID',
  );
  redisSubscriber = new Redis(redisUrl.toString(), redisClientOptions());
  await withTimeout(
    redisSubscriber.connect(),
    PHASE_TIMEOUT_MS,
    'REDIS_SUBSCRIBER_CONNECT_TIMEOUT',
  );
  await withTimeout(
    redisSubscriber.psubscribe('socket.io#*'),
    PHASE_TIMEOUT_MS,
    'REDIS_SUBSCRIBER_PSUBSCRIBE_TIMEOUT',
  );
  redisPublishGate = await startRedisPublishGate(redisUrl);

  stage = 'direct-kafka-producer';
  directProducer = kafka.producer({
    allowAutoTopicCreation: false,
    idempotent: true,
    maxInFlightRequests: 1,
  });
  await withTimeout(
    directProducer.connect(),
    PHASE_TIMEOUT_MS,
    'KAFKA_DIRECT_PRODUCER_CONNECT_TIMEOUT',
  );

  const deadLetterObserved = createKafkaRecordObserver(
    kafka,
    deadLetterObserverGroup,
    deadLetterTopic,
  );
  deadLetterConsumer = deadLetterObserved.consumer;
  deadLetterConsumerRun = deadLetterObserved.run;
  await withTimeout(
    deadLetterObserved.ready,
    PHASE_TIMEOUT_MS,
    'KAFKA_DLQ_OBSERVER_READY_TIMEOUT',
  );

  stage = 'kafka-consumer';
  const consumedEnvelope = deferred();
  const consumerJoined = deferred();
  let expectedEventId = null;
  let expectedDeliveryId = null;
  let matchingDeliveries = 0;
  kafkaConsumer = kafka.consumer({ groupId: consumerGroup });
  kafkaConsumer.on(kafkaConsumer.events.GROUP_JOIN, () => {
    consumerGroupJoined = true;
    consumerJoined.resolve();
  });
  await withTimeout(
    kafkaConsumer.connect(),
    PHASE_TIMEOUT_MS,
    'KAFKA_CONSUMER_CONNECT_TIMEOUT',
  );
  await kafkaConsumer.subscribe({ topic, fromBeginning: false });
  kafkaConsumerRun = kafkaConsumer.run({
    eachMessage: async ({ message }) => {
      let envelope;
      try {
        envelope = JSON.parse(message.value?.toString('utf8') ?? '');
      } catch {
        consumedEnvelope.reject(new ProofError('KAFKA_ENVELOPE_INVALID_JSON'));
        return;
      }

      if (!expectedEventId || envelope?.id !== expectedEventId) return;
      matchingDeliveries += 1;
      const delivery = {
        envelope,
        key: message.key?.toString('utf8') ?? null,
        traceparent: headerText(message.headers?.traceparent),
      };
      if (matchingDeliveries === 1) consumedEnvelope.resolve(delivery);
    },
  });
  void kafkaConsumerRun.catch((error) => consumedEnvelope.reject(error));
  await withTimeout(
    consumerJoined.promise,
    PHASE_TIMEOUT_MS,
    'KAFKA_CONSUMER_GROUP_JOIN_TIMEOUT',
  );

  stage = 'domain-event';
  const tenant = await withFixtureSystemScope(() =>
    prisma.tenant.create({
      data: {
        name: 'Outbox Kafka process proof',
        slug: `outbox-kafka-proof-${runId}`,
      },
    }),
  );
  const branch = await withTenantScope(tenant.id, () =>
    prisma.branch.create({
      data: {
        tenantId: tenant.id,
        name: 'Outbox Kafka proof branch',
        slug: `outbox-kafka-proof-${runId}`,
      },
    }),
  );
  const aggregateId = `outbox-proof-${runId}`;
  const partitionKey = eventPartitionKey({
    tenantId: tenant.id,
    branchId: branch.id,
    aggregateType: 'OutboxProof',
    aggregateId,
  });
  const domainEvents = new DomainEventsService(prisma, runtimeConfig);
  const recorded = await withTenantScope(tenant.id, () =>
    withSyntheticActiveSpan(
      otelTrace,
      {
        traceId,
        spanId,
        traceFlags: TraceFlags.SAMPLED,
        isRemote: false,
      },
      () =>
        domainEvents.append({
          tenantId: tenant.id,
          branchId: branch.id,
          aggregateType: 'OutboxProof',
          aggregateId,
          aggregateVersion: 1,
          eventType: 'proof.outbox.created',
          eventVersion: 1,
          topic,
          partitionKey,
          payload: {
            opaque: payloadSentinel,
            proofVersion: 1,
          },
          metadata: {
            // DomainEventsService must replace this untrusted value with the
            // synthetic server span above before the relay sees the envelope.
            traceparent: `${traceparent}\r\nx-forged: rejected`,
            source: 'outbox-kafka-process-proof',
          },
        }),
    ),
  );
  invariant(recorded, 'DOMAIN_EVENT_WAS_NOT_RECORDED');
  expectedEventId = recorded.eventStoreEntry.id;
  expectedDeliveryId = recorded.outboxEvent.id;
  invariant(
    isPlainObject(recorded.outboxEvent.metadata),
    'OUTBOX_METADATA_NOT_OBJECT',
  );
  invariant(
    recorded.outboxEvent.metadata.traceparent === traceparent,
    'OUTBOX_TRACEPARENT_NOT_CANONICAL',
  );
  invariant(
    recorded.outboxEvent.metadata.eventStoreEntryId ===
      recorded.eventStoreEntry.id,
    'OUTBOX_EVENT_STORE_LINK_MISSING',
  );

  stage = 'disconnected-publisher-failure';
  publisher = new KafkaIntegrationEventPublisher(runtimeConfig);
  attachSyntheticPublisherTracer(publisher, {
    traceId,
    spanId: producerSpanId,
    traceFlags: TraceFlags.SAMPLED,
    isRemote: false,
  });
  relay = new OutboxService(prisma, runtimeConfig, publisher);
  const capturedFailure = await captureProcessOutput(() => flushRelay(1));
  if (
    capturedFailure.result.claimed !== 1 ||
    capturedFailure.result.published !== 0 ||
    capturedFailure.result.failed !== 1
  ) {
    throw new ProofError(
      `OUTBOX_DISCONNECTED_FAILURE_NOT_OBSERVED_C${safeCounter(capturedFailure.result.claimed)}_P${safeCounter(capturedFailure.result.published)}_F${safeCounter(capturedFailure.result.failed)}_L${safeCounter(capturedFailure.result.ownershipLost)}`,
    );
  }
  invariant(
    !capturedFailure.output.includes(payloadSentinel),
    'OUTBOX_PAYLOAD_LEAKED_TO_LOG',
  );
  const failed = await withTenantScope(tenant.id, () =>
    prisma.outboxEvent.findUnique({
      where: { id: expectedDeliveryId },
      select: {
        status: true,
        attempts: true,
        lastError: true,
        lockedAt: true,
        lockedBy: true,
        publishedAt: true,
      },
    }),
  );
  invariant(failed?.status === 'FAILED', 'OUTBOX_NOT_MARKED_FAILED');
  invariant(failed.attempts === 1, 'OUTBOX_FAILURE_ATTEMPT_COUNT_INVALID');
  invariant(
    failed.lockedAt === null && failed.lockedBy === null,
    'OUTBOX_FAILURE_LOCK_NOT_RELEASED',
  );
  invariant(failed.publishedAt === null, 'OUTBOX_FAILED_ALREADY_PUBLISHED');
  invariant(
    !failed.lastError?.includes(payloadSentinel),
    'OUTBOX_PAYLOAD_LEAKED_TO_LAST_ERROR',
  );

  // Avoid sleeping for the production backoff. This test owns the disposable
  // row and makes only that row immediately eligible for the recovery claim.
  await withTenantScope(tenant.id, () =>
    prisma.outboxEvent.update({
      where: { id: expectedDeliveryId },
      data: { availableAt: new Date(0) },
    }),
  );

  stage = 'inbox-production-consumer-start';
  activeInboxWorker = await startKafkaInboxWorker({
    brokers,
    databaseUrl: isolatedDatabaseUrl.toString(),
    groupId: inboxConsumerGroup,
    redisUrl: redisPublishGate.url,
  });
  inboxConsumerGroupJoined = true;
  await waitForKafkaGroupMember(kafkaAdmin, inboxConsumerGroup);

  const normalRealtime = observeRealtimeInvalidation(
    redisSubscriber,
    expectedEventId,
    [payloadSentinel],
  );
  stage = 'publisher-recovery';
  await withTimeout(
    publisher.onModuleInit(),
    PHASE_TIMEOUT_MS,
    'KAFKA_PUBLISHER_CONNECT_TIMEOUT',
  );
  const recovered = await withTimeout(
    flushRelay(1),
    PHASE_TIMEOUT_MS,
    'OUTBOX_RECOVERY_TIMEOUT',
  );
  invariant(
    recovered.claimed === 1 &&
      recovered.published === 1 &&
      recovered.failed === 0,
    'OUTBOX_RECOVERY_NOT_PUBLISHED',
  );

  stage = 'kafka-consumption';
  const consumed = await withTimeout(
    consumedEnvelope.promise,
    PHASE_TIMEOUT_MS,
    'KAFKA_MESSAGE_CONSUME_TIMEOUT',
  );
  await assertKafkaRecordDelta(kafkaAdmin, topic, sourceStartOffset, 1);
  invariant(matchingDeliveries === 1, 'KAFKA_DELIVERY_COUNT_INVALID');
  invariant(
    consumed.envelope?.id === expectedEventId,
    'KAFKA_EVENT_ID_MISMATCH',
  );
  invariant(
    consumed.envelope?.deliveryId === expectedDeliveryId,
    'KAFKA_DELIVERY_ID_MISMATCH',
  );
  invariant(consumed.key === partitionKey, 'KAFKA_PARTITION_KEY_MISMATCH');
  invariant(
    consumed.traceparent === producerTraceparent,
    'KAFKA_TRACEPARENT_HEADER_MISMATCH',
  );
  invariant(
    consumed.envelope?.metadata?.traceparent === traceparent,
    'KAFKA_TRACEPARENT_METADATA_MISMATCH',
  );
  invariant(
    consumed.envelope?.payload?.opaque === payloadSentinel,
    'KAFKA_PAYLOAD_MISMATCH',
  );
  const normalOffset = addOffset(sourceStartOffset, 1);
  await Promise.all([
    withTenantScope(tenant.id, () =>
      waitForInboxReceipt(prisma, inboxConsumerGroup, expectedEventId),
    ),
    normalRealtime.promise,
    waitForConsumerOffset(kafkaAdmin, inboxConsumerGroup, topic, normalOffset),
  ]);
  invariant(normalRealtime.observed, 'INBOX_REALTIME_INVALIDATION_MISSING');

  stage = 'inbox-db-commit-before-redis-crash';
  const crashEvent = integrationEvent({
    id: `crash-${runId}`,
    deliveryId: `crash-delivery-${runId}`,
    tenantId: tenant.id,
    branchId: branch.id,
    aggregateId,
    payloadSentinel: crashPayloadSentinel,
  });
  const crashRealtime = observeRealtimeInvalidation(
    redisSubscriber,
    crashEvent.id,
    [crashPayloadSentinel],
  );
  const blockedPublish = redisPublishGate.blockNextPublish();
  await produceIntegrationEvent(directProducer, partitionKey, crashEvent);
  await Promise.all([
    withTimeout(
      blockedPublish,
      PHASE_TIMEOUT_MS,
      'REDIS_PUBLISH_BLOCK_NOT_REACHED',
    ),
    withTenantScope(tenant.id, () =>
      waitForInboxReceipt(prisma, inboxConsumerGroup, crashEvent.id),
    ),
  ]);
  invariant(
    (await fetchConsumerOffset(kafkaAdmin, inboxConsumerGroup, topic)) ===
      normalOffset,
    'INBOX_DB_COMMIT_CRASH_OFFSET_WAS_COMMITTED',
  );
  invariant(
    !crashRealtime.observed,
    'INBOX_DB_COMMIT_CRASH_REALTIME_WAS_PUBLISHED',
  );
  const crashReceipt = await withTenantScope(tenant.id, () =>
    prisma.inboxMessage.findUnique({
      where: {
        consumer_eventId: {
          consumer: inboxConsumerGroup,
          eventId: crashEvent.id,
        },
      },
      select: { id: true, processedAt: true },
    }),
  );
  invariant(
    crashReceipt?.processedAt instanceof Date,
    'INBOX_DB_COMMIT_CRASH_RECEIPT_NOT_COMPLETED',
  );
  await crashInboxWorker(activeInboxWorker);
  assertWorkerOutputSafe(activeInboxWorker, [
    payloadSentinel,
    crashPayloadSentinel,
  ]);
  redisPublishGate.allowPublishes();

  stage = 'inbox-crash-restart-dedup';
  activeInboxWorker = await startKafkaInboxWorker({
    brokers,
    databaseUrl: isolatedDatabaseUrl.toString(),
    groupId: inboxConsumerGroup,
    redisUrl: redisPublishGate.url,
  });
  await waitForKafkaGroupMember(kafkaAdmin, inboxConsumerGroup);
  const recoveredOffset = addOffset(sourceStartOffset, 2);
  await Promise.all([
    crashRealtime.promise,
    waitForConsumerOffset(
      kafkaAdmin,
      inboxConsumerGroup,
      topic,
      recoveredOffset,
    ),
  ]);
  const recoveredCrashReceipt = await withTenantScope(tenant.id, () =>
    prisma.inboxMessage.findUnique({
      where: {
        consumer_eventId: {
          consumer: inboxConsumerGroup,
          eventId: crashEvent.id,
        },
      },
      select: { id: true, processedAt: true },
    }),
  );
  invariant(
    recoveredCrashReceipt?.id === crashReceipt.id &&
      recoveredCrashReceipt.processedAt?.getTime() ===
        crashReceipt.processedAt.getTime(),
    'INBOX_RESTART_DID_NOT_DEDUPLICATE_RECEIPT',
  );

  stage = 'inbox-poison-dlq';
  const poisonValue = Buffer.from(poisonPayloadSentinel, 'utf8');
  const poisonKey = Buffer.from(poisonKeySentinel, 'utf8');
  await produceRawKafkaMessage(directProducer, poisonKey, poisonValue);
  const deadLetterRecord = await withTimeout(
    deadLetterObserved.record,
    PHASE_TIMEOUT_MS,
    'KAFKA_DLQ_RECORD_TIMEOUT',
  );
  const poisonOffset = addOffset(sourceStartOffset, 3);
  await waitForConsumerOffset(
    kafkaAdmin,
    inboxConsumerGroup,
    topic,
    poisonOffset,
  );
  assertSanitizedDeadLetter(deadLetterRecord, {
    sourceOffset: addOffset(sourceStartOffset, 2),
    poisonKey,
    poisonValue,
  });
  invariant(
    (await topicHighOffset(kafkaAdmin, deadLetterTopic)) === '1',
    'KAFKA_DLQ_RECORD_COUNT_INVALID',
  );
  await assertWorkerReady(activeInboxWorker);

  stage = 'inbox-transient-database-failure';
  // CONTRATO NOVO (incidente de 14/08/2026). O contrato antigo deste stage —
  // worker sai com status != 0 e a restart policy da plataforma reentrega —
  // foi exatamente o que virou desastre em producao: com uma causa
  // deterministica no mesmo offset, cada restart repetia a falha, o budget de
  // restart do Railway esgotou e o consumer ficou CRASHED, morto para TODAS
  // as particoes. Agora o eachMessage nunca derruba o processo: a particao
  // fica PARKED — evento estruturado kafka_inbox_delivery_parked com backoff,
  // seek de volta ao MESMO offset (nada commitado, nada quarentenado), o
  // worker segue vivo respondendo readiness — e quando a dependencia volta o
  // consumo recupera SOZINHO, sem restart. A recuperacao automatica e a
  // metade que o contrato antigo nunca provou.
  const transientEvent = integrationEvent({
    id: `transient-${runId}`,
    deliveryId: `transient-delivery-${runId}`,
    tenantId: tenant.id,
    branchId: branch.id,
    aggregateId,
    payloadSentinel: transientPayloadSentinel,
  });
  const transientRealtime = observeRealtimeInvalidation(
    redisSubscriber,
    transientEvent.id,
    [transientPayloadSentinel],
  );
  await testClient.query(
    `ALTER TABLE "${databaseSchema}"."InboxMessage" RENAME TO "InboxMessage_process_proof_unavailable"`,
  );
  inboxTableRenamed = true;
  await produceIntegrationEvent(directProducer, partitionKey, transientEvent);
  // (b) O park e observavel: evento estruturado com backoff explicito.
  await waitForWorkerLog(
    activeInboxWorker,
    '"event":"kafka_inbox_delivery_parked"',
    'KAFKA_TRANSIENT_DB_PARK_NOT_OBSERVED',
  );
  invariant(
    /"event":"kafka_inbox_delivery_parked"[^\n]*"backoffMs":\d+/.test(
      stripAnsi(activeInboxWorker.output),
    ),
    'KAFKA_TRANSIENT_DB_PARK_BACKOFF_MISSING',
  );
  // O ciclo park -> seek -> redelivery -> park de fato gira no MESMO offset:
  // a segunda passada so existe se o seek reentregou a mesma mensagem.
  await waitForWorkerLog(
    activeInboxWorker,
    '"consecutiveFailures":2',
    'KAFKA_TRANSIENT_DB_PARK_DID_NOT_REDELIVER',
  );
  // (a) O worker NAO sai e continua respondendo readiness durante o park.
  assertWorkerRunning(activeInboxWorker, 'KAFKA_TRANSIENT_DB_WORKER_EXITED');
  await assertWorkerReady(activeInboxWorker);
  // (c) O offset NAO avanca e nada vai para a quarentena durante o park.
  invariant(
    (await fetchConsumerOffset(kafkaAdmin, inboxConsumerGroup, topic)) ===
      poisonOffset,
    'KAFKA_TRANSIENT_DB_OFFSET_WAS_COMMITTED',
  );
  invariant(
    (await topicHighOffset(kafkaAdmin, deadLetterTopic)) === '1',
    'KAFKA_TRANSIENT_DB_WAS_QUARANTINED',
  );
  invariant(
    !transientRealtime.observed,
    'KAFKA_TRANSIENT_DB_REALTIME_WAS_PUBLISHED',
  );
  assertWorkerOutputSafe(activeInboxWorker, [
    payloadSentinel,
    crashPayloadSentinel,
    poisonPayloadSentinel,
    poisonKeySentinel,
    transientPayloadSentinel,
  ]);
  await restoreInboxTable(testClient);

  stage = 'inbox-transient-database-recovery';
  // (d) MESMO processo, sem restart: com o banco de volta, o proximo ciclo do
  // park reentrega via seek e a mensagem completa (Inbox processed + realtime
  // + offset commitado).
  const finalOffset = addOffset(sourceStartOffset, 4);
  await Promise.all([
    transientRealtime.promise,
    withTenantScope(tenant.id, () =>
      waitForInboxReceipt(prisma, inboxConsumerGroup, transientEvent.id),
    ),
    waitForConsumerOffset(kafkaAdmin, inboxConsumerGroup, topic, finalOffset),
  ]);
  // O worker atravessou a falha e a recuperacao inteiras sem sair.
  assertWorkerRunning(
    activeInboxWorker,
    'KAFKA_TRANSIENT_DB_WORKER_EXITED_DURING_RECOVERY',
  );
  await assertWorkerReady(activeInboxWorker);
  const inboxReceipts = await withTenantScope(tenant.id, () =>
    prisma.inboxMessage.count({
      where: {
        consumer: inboxConsumerGroup,
        eventId: {
          in: [expectedEventId, crashEvent.id, transientEvent.id],
        },
      },
    }),
  );
  invariant(inboxReceipts === 3, 'INBOX_RECEIPT_COUNT_INVALID');

  const published = await withTenantScope(tenant.id, () =>
    prisma.outboxEvent.findUnique({
      where: { id: expectedDeliveryId },
      select: {
        status: true,
        attempts: true,
        lastError: true,
        lockedAt: true,
        lockedBy: true,
        publishedAt: true,
      },
    }),
  );
  invariant(published?.status === 'PUBLISHED', 'OUTBOX_NOT_MARKED_PUBLISHED');
  invariant(published.attempts === 2, 'OUTBOX_RECOVERY_ATTEMPT_COUNT_INVALID');
  invariant(
    published.publishedAt instanceof Date,
    'OUTBOX_PUBLISHED_AT_MISSING',
  );
  invariant(
    published.lockedAt === null && published.lockedBy === null,
    'OUTBOX_PUBLISHED_LOCK_NOT_RELEASED',
  );
  invariant(published.lastError === null, 'OUTBOX_PUBLISHED_ERROR_NOT_CLEARED');

  proofResult = {
    event: 'outbox_kafka_process_proof_passed',
    eventRef: sha256(expectedEventId).slice(0, 24),
    failedAttempts: failed.attempts,
    publishedAttempts: published.attempts,
    matchingDeliveries,
    inboxReceipts,
    consumerEntrypoint: 'dist/worker.js --profile=kafka-consumer',
    sourceOffsets: {
      start: sourceStartOffset,
      committed: finalOffset,
    },
    realtimeInvalidations: 3,
    dbCommitCrashWithoutOffset: true,
    restartDeduplicatedAndRepublished: true,
    poisonQuarantinedSanitized: true,
    transientDatabaseFailureRetriedWithoutDlq: true,
    transientDatabaseParkedWithoutExit: true,
    transientDatabaseSelfRecoveredWithoutRestart: true,
    traceparentCanonical: true,
    producerTraceContinued: true,
    payloadAbsentFromFailureOutput: true,
  };
} catch (error) {
  if (activeInboxWorker) emitWorkerDebug(activeInboxWorker);
  failure = safeFailure(stage, error);
} finally {
  cleanupFailures = await cleanup();
  if (progressTimer) clearInterval(progressTimer);
}

// Node emits process warnings on a later turn of the event loop. Give the
// listener one turn so this proof also detects the KafkaJS hot-timer
// regression patched by the workspace dependency policy.
await delay(0);
if (negativeTimerWarnings > 0 && !failure) {
  failure = safeFailure(
    'runtime-warnings',
    new ProofError('KAFKA_NEGATIVE_TIMER_WARNING'),
  );
}

if (failure || cleanupFailures.length > 0 || !proofResult) {
  process.exitCode = 1;
  console.error(
    JSON.stringify({
      event: 'outbox_kafka_process_proof_failed',
      ...(failure ? { failure } : {}),
      cleanupFailures,
    }),
  );
} else {
  console.log(JSON.stringify(proofResult));
}

// KafkaJS and instrumented runtime dependencies may retain unref-ineligible
// Windows handles after every owned resource has been disconnected. This file
// is a finite process proof, so terminate deterministically only after cleanup,
// the warning turn and the final sanitized result have completed.
process.exit(process.exitCode ?? 0);

function loadDependencies() {
  require('reflect-metadata');
  const { ConfigService } = require('@nestjs/config');
  const { TraceFlags, trace: otelTrace } = require('@opentelemetry/api');
  const { Kafka, logLevel: kafkaLogLevel } = require('kafkajs');
  const RedisModule = require('ioredis');
  const Redis = RedisModule.default ?? RedisModule;
  const { Client } = require('pg');
  const { PrismaService } = require('../dist/database/prisma.service.js');
  const {
    TenantContextService,
  } = require('../dist/database/tenant-context.service.js');
  const {
    DomainEventsService,
  } = require('../dist/domain-events/domain-events.service.js');
  const {
    KafkaIntegrationEventPublisher,
  } = require('../dist/domain-events/kafka-integration-event-publisher.js');
  const { OutboxService } = require('../dist/domain-events/outbox.service.js');

  return {
    Client,
    ConfigService,
    DomainEventsService,
    Kafka,
    KafkaIntegrationEventPublisher,
    OutboxService,
    PrismaService,
    Redis,
    TenantContextService,
    TraceFlags,
    kafkaLogLevel,
    otelTrace,
  };
}

function requiredDatabaseUrl() {
  const value = process.env.TEST_DATABASE_URL?.trim();
  if (!value) throw new ProofError('TEST_DATABASE_URL_REQUIRED');

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new ProofError('TEST_DATABASE_URL_INVALID');
  }
  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') {
    throw new ProofError('TEST_DATABASE_URL_PROTOCOL_INVALID');
  }
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!database) throw new ProofError('TEST_DATABASE_NAME_REQUIRED');

  const local = LOCAL_DATABASE_HOSTS.has(normalizeHost(url.hostname));
  const namedTestDatabase = /(^|[_-])test($|[_-])/i.test(database);
  if (!local && !namedTestDatabase) {
    throw new ProofError('UNSAFE_REMOTE_TEST_DATABASE');
  }
  return url;
}

function requiredSafeKafkaBrokers() {
  const value = process.env.KAFKA_BROKERS?.trim();
  if (!value) throw new ProofError('KAFKA_BROKERS_REQUIRED');
  const brokers = value
    .split(',')
    .map((broker) => broker.trim())
    .filter(Boolean);
  if (brokers.length === 0) throw new ProofError('KAFKA_BROKERS_REQUIRED');

  for (const broker of brokers) {
    let parsed;
    try {
      parsed = new URL(`tcp://${broker}`);
    } catch {
      throw new ProofError('KAFKA_BROKER_INVALID');
    }
    const port = Number(parsed.port);
    const pathSafe = parsed.pathname === '' || parsed.pathname === '/';
    if (
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash ||
      !pathSafe ||
      !Number.isInteger(port) ||
      port < 1 ||
      port > 65_535
    ) {
      throw new ProofError('KAFKA_BROKER_INVALID');
    }
    if (!SAFE_KAFKA_HOSTS.has(normalizeHost(parsed.hostname))) {
      throw new ProofError('UNSAFE_KAFKA_BROKER');
    }
  }
  return brokers;
}

function normalizeHost(value) {
  return value.toLowerCase().replace(/^\[|\]$/g, '');
}

function requiredPlaintextKafka() {
  const value = process.env.KAFKA_SSL?.trim().toLowerCase();
  if (value !== 'false') {
    throw new ProofError('KAFKA_SSL_MUST_BE_FALSE_FOR_LOCAL_PROOF');
  }
  return false;
}

function requiredSafeRedisUrl() {
  const value = process.env.REDIS_URL?.trim();
  if (!value) throw new ProofError('REDIS_URL_REQUIRED');
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new ProofError('REDIS_URL_INVALID');
  }
  if (
    url.protocol !== 'redis:' ||
    !SAFE_REDIS_HOSTS.has(normalizeHost(url.hostname))
  ) {
    throw new ProofError('UNSAFE_REDIS_URL');
  }
  const port = url.port ? Number(url.port) : 6379;
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
    throw new ProofError('REDIS_URL_INVALID');
  }
  return url;
}

function redisClientOptions() {
  return {
    lazyConnect: true,
    connectTimeout: 2_000,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    retryStrategy: () => null,
  };
}

function assertBuildExists() {
  for (const file of REQUIRED_BUILD_FILES) {
    if (!existsSync(join(DIST_DIRECTORY, file))) {
      throw new ProofError('API_BUILD_REQUIRED');
    }
  }
}

async function withSyntheticActiveSpan(otelTrace, spanContext, operation) {
  const descriptor = Object.getOwnPropertyDescriptor(
    otelTrace,
    'getActiveSpan',
  );
  if (!descriptor?.writable) {
    throw new ProofError('TRACE_CONTEXT_TEST_SEAM_UNAVAILABLE');
  }
  const original = otelTrace.getActiveSpan;
  otelTrace.getActiveSpan = () => ({ spanContext: () => spanContext });
  try {
    return await operation();
  } finally {
    otelTrace.getActiveSpan = original;
  }
}

/**
 * The process proof deliberately does not start an exporter or a telemetry
 * backend. This deterministic tracer seam still exercises the compiled
 * publisher's producer-span traceparent formatting without network telemetry.
 */
function attachSyntheticPublisherTracer(target, spanContext) {
  if (!target || !Object.hasOwn(target, 'tracer')) {
    throw new ProofError('PUBLISHER_TRACER_TEST_SEAM_UNAVAILABLE');
  }
  target.tracer = {
    startActiveSpan(_name, _options, callback) {
      return callback({
        spanContext: () => spanContext,
        setStatus: () => undefined,
        end: () => undefined,
      });
    },
  };
}

async function captureProcessOutput(operation) {
  const chunks = [];
  const stdoutWrite = process.stdout.write;
  const stderrWrite = process.stderr.write;
  process.stdout.write = capturedWrite(chunks);
  process.stderr.write = capturedWrite(chunks);
  try {
    return { result: await operation(), output: chunks.join('') };
  } finally {
    process.stdout.write = stdoutWrite;
    process.stderr.write = stderrWrite;
  }
}

function capturedWrite(chunks) {
  return function write(chunk, encoding, callback) {
    chunks.push(
      Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk),
    );
    const done = typeof encoding === 'function' ? encoding : callback;
    if (typeof done === 'function') queueMicrotask(done);
    return true;
  };
}

async function flushRelay(limit) {
  invariant(relay, 'OUTBOX_RELAY_NOT_INITIALIZED');
  const operation = withOutboxSystemScope(() => relay.flushPending(limit));
  relayOperation = operation;
  try {
    return await operation;
  } finally {
    if (relayOperation === operation) relayOperation = null;
  }
}

function withTenantScope(tenantId, operation) {
  invariant(tenantContext, 'TENANT_CONTEXT_NOT_INITIALIZED');
  return tenantContext.runWithTenant(tenantId, operation);
}

function withFixtureSystemScope(operation) {
  invariant(tenantContext, 'TENANT_CONTEXT_NOT_INITIALIZED');
  return tenantContext.runWithSystemScope(
    {
      name: 'test-fixture',
      owner: 'TenantIsolationTestHarness',
      reason: 'Preparar e verificar canario Kafka isolado',
    },
    operation,
  );
}

function withOutboxSystemScope(operation) {
  invariant(tenantContext, 'TENANT_CONTEXT_NOT_INITIALIZED');
  return tenantContext.runWithSystemScope(
    {
      name: 'background-job-execution',
      owner: 'BackgroundJobProcessor.process',
      reason: 'Executar relay global do outbox no canario',
      subject: 'outbox.relay',
    },
    operation,
  );
}

async function startKafkaInboxWorker({
  brokers,
  databaseUrl,
  groupId,
  redisUrl,
}) {
  const port = await availablePort();
  const child = spawn(
    process.execPath,
    [join(DIST_DIRECTORY, 'worker.js'), '--profile=kafka-consumer'],
    {
      // O runtime compilado nao depende do cwd, e o diretorio dist nao possui
      // `.env`. Assim o filho usa somente a allowlist abaixo, sem herdar
      // REDIS_HOST/PORT ou credenciais locais do checkout.
      cwd: DIST_DIRECTORY,
      env: kafkaInboxWorkerEnvironment({
        brokers,
        databaseUrl,
        groupId,
        port,
        redisUrl,
      }),
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    },
  );
  const closed = deferred();
  const state = {
    child,
    closed: closed.promise,
    output: '',
    outputOverflow: false,
    port,
  };
  const append = (chunk) => {
    if (state.outputOverflow) return;
    const value = chunk.toString('utf8');
    if (
      Buffer.byteLength(state.output, 'utf8') +
        Buffer.byteLength(value, 'utf8') >
      PROCESS_OUTPUT_LIMIT
    ) {
      state.outputOverflow = true;
      child.kill('SIGKILL');
      return;
    }
    state.output += value;
  };
  child.stdout?.on('data', append);
  child.stderr?.on('data', append);
  child.once('error', () => closed.resolve({ code: null, signal: 'error' }));
  child.once('close', (code, signal) => closed.resolve({ code, signal }));
  // Register ownership before the first await. A bootstrap timeout must not
  // leave a detached worker outside the deterministic cleanup path.
  inboxWorkers.push(state);

  try {
    await waitForWorkerLog(
      state,
      '"event":"realtime_effect_publisher_connected"',
      'KAFKA_WORKER_REDIS_PUBLISHER_NOT_READY',
    );
    await waitForWorkerLog(
      state,
      '"event":"kafka_inbox_consumer_connected","topicCount":1',
      'KAFKA_WORKER_CONSUMER_NOT_READY',
    );
    await assertWorkerReady(state);
  } catch (error) {
    emitWorkerDebug(state);
    if (error instanceof ProofError) {
      throw new ProofError(error.proofCode, workerStartupDiagnostic(state));
    }
    throw error;
  }
  return state;
}

function redactWorkerDebugOutput(value) {
  return stripAnsi(value)
    .replaceAll(payloadSentinel, '[payload]')
    .replaceAll(crashPayloadSentinel, '[payload]')
    .replaceAll(poisonPayloadSentinel, '[payload]')
    .replaceAll(poisonKeySentinel, '[payload]')
    .replaceAll(transientPayloadSentinel, '[payload]')
    .replaceAll(runId, '[run]')
    .replaceAll(disposableDatabase, '[database]')
    .replace(/(postgres(?:ql)?:\/\/)[^@\s]+@/gi, '$1[credentials]@')
    .replace(/(redis(?:s)?:\/\/)[^@\s]+@/gi, '$1[credentials]@')
    .replace(/[A-Fa-f0-9]{32,}/g, '[token]')
    .slice(-12_000);
}

function workerStartupDiagnostic(state) {
  const output = stripAnsi(state.output);
  const kafkaJsErrors = (output.match(/"level":"ERROR"/g) ?? []).length;
  return {
    processExited:
      state.child.exitCode !== null || state.child.signalCode !== null,
    outputOverflow: state.outputOverflow,
    redisConnected: output.includes(
      '"event":"realtime_effect_publisher_connected"',
    ),
    kafkaConsumerConnected: output.includes(
      '"event":"kafka_inbox_consumer_connected","topicCount":1',
    ),
    workerBootstrapped: output.includes('Background worker iniciado'),
    bootstrapFailed: output.includes('worker.bootstrap.failed'),
    kafkaJsErrors: Math.min(9, kafkaJsErrors),
    kafkaConnectionError:
      output.includes('[Connection] Connection error') ||
      output.includes('KafkaJSConnectionError'),
    kafkaRequestTimeout:
      output.includes('Request timed out') ||
      output.includes('KafkaJSRequestTimeoutError'),
  };
}

function emitWorkerDebug(state) {
  if (process.env.PROCESS_PROOF_DEBUG_WORKER !== 'true' || state.debugEmitted) {
    return;
  }
  state.debugEmitted = true;
  console.error(
    JSON.stringify({
      event: 'outbox_kafka_worker_debug',
      output: redactWorkerDebugOutput(state.output),
    }),
  );
}

function stripAnsi(value) {
  return value.replace(/\u001B\[[0-?]*[ -/]*[@-~]/g, '');
}

function kafkaInboxWorkerEnvironment({
  brokers,
  databaseUrl,
  groupId,
  port,
  redisUrl,
}) {
  const environment = {};
  for (const name of ['SystemRoot', 'WINDIR', 'PATH', 'TEMP', 'TMP']) {
    if (process.env[name]) environment[name] = process.env[name];
  }
  return {
    ...environment,
    NODE_ENV: 'test',
    TENANT_GUARD_MODE: 'enforce',
    DATABASE_URL: databaseUrl,
    DATABASE_POOL_SIZE: '4',
    REDIS_URL: redisUrl,
    BACKGROUND_JOBS_QUEUE_PREFIX: redisNamespace,
    KAFKA_ENABLED: 'true',
    KAFKA_BROKERS: brokers.join(','),
    KAFKA_SSL: 'false',
    KAFKA_ALLOW_AUTO_TOPIC_CREATION: 'false',
    KAFKA_CONSUMER_CLIENT_ID: `mawall-inbox-${runId}`,
    KAFKA_CONSUMER_GROUP_ID: groupId,
    KAFKA_CONSUMER_TOPICS: topic,
    KAFKA_CONSUMER_DLQ_TOPIC: deadLetterTopic,
    KAFKA_CONSUMER_FROM_BEGINNING: 'false',
    KAFKA_CONSUMER_PARTITIONS_CONCURRENTLY: '1',
    KAFKA_CONSUMER_SESSION_TIMEOUT_MS: '6000',
    KAFKA_CONSUMER_HEARTBEAT_INTERVAL_MS: '1000',
    KAFKA_CONSUMER_HEARTBEAT_TTL_MS: '5000',
    // Stage de outage (park): backoff curto para o ciclo seek->redelivery ser
    // observavel dentro do prazo da fase, e limite de falhas desconhecidas no
    // teto do schema (100) — a indisponibilidade do banco nao pode virar
    // quarentena antes de o harness restaurar a tabela (com backoff <=2s, 100
    // tentativas dao ~200s de folga). O caminho do limite (DLQ + QUARANTINED
    // + commit) e provado por spec unitario do consumer.
    KAFKA_CONSUMER_PARK_BACKOFF_INITIAL_MS: '250',
    KAFKA_CONSUMER_PARK_BACKOFF_MAX_MS: '2000',
    KAFKA_CONSUMER_UNKNOWN_FAILURE_LIMIT: '100',
    REALTIME_REDIS_ADAPTER_ENABLED: 'true',
    REALTIME_REDIS_EMITTER_ENABLED: 'true',
    WORKER_HEALTH_ENABLED: 'true',
    LISTEN_HOST: '127.0.0.1',
    PORT: String(port),
    OUTBOX_RELAY_ENABLED: 'false',
    WEBHOOKS_ENABLED: 'false',
    INTEGRATION_SYNC_ENABLED: 'false',
    PROJECTIONS_SCHEDULER_ENABLED: 'false',
    DEADLINE_MONITOR_ENABLED: 'false',
    ALERTS_ENGINE_ENABLED: 'false',
    LOAD_MONITOR_ENABLED: 'false',
    PATTERN_MONITOR_ENABLED: 'false',
    OUTCOME_MONITOR_ENABLED: 'false',
    CONSOLIDATION_MONITOR_ENABLED: 'false',
    INITIATIVE_MONITOR_ENABLED: 'false',
    INITIATIVE_ROLLOUT_ENABLED: 'false',
    AUTOPILOT_ENABLED: 'false',
    OTEL_ENABLED: 'false',
    HTTP_ACCESS_LOG_ENABLED: 'false',
    METRICS_ENABLED: 'false',
    JWT_ACCESS_SECRET: 'process-proof-access-secret-32-characters',
    JWT_REFRESH_SECRET: 'process-proof-refresh-secret-distinct-32-chars',
    MFA_ENCRYPTION_KEY: 'ab'.repeat(32),
    CORS_ORIGIN: 'http://127.0.0.1:5173',
    FRONTEND_URL: 'http://127.0.0.1:5173',
    SUPER_ADMIN_EMAILS: '',
    ...(process.env.PROCESS_PROOF_DEBUG_WORKER === 'true'
      ? { PROCESS_PROOF_DEBUG_WORKER: 'true' }
      : {}),
  };
}

async function waitForWorkerLog(state, expected, code) {
  let active = true;
  const polling = (async () => {
    while (active && !state.output.includes(expected)) {
      assertWorkerRunning(state, code);
      await delay(50);
    }
  })();
  try {
    await withTimeout(polling, PHASE_TIMEOUT_MS, code);
  } finally {
    active = false;
  }
}

async function assertWorkerReady(state) {
  let active = true;
  const polling = (async () => {
    while (active) {
      assertWorkerRunning(state, 'KAFKA_WORKER_EXITED_BEFORE_READY');
      try {
        const response = await fetch(
          `http://127.0.0.1:${state.port}/health/ready`,
          { signal: AbortSignal.timeout(1_000) },
        );
        if (response.ok) {
          const body = await response.json();
          if (body.status === 'ready' && body.component === 'kafka-consumer') {
            return;
          }
        }
      } catch {
        // Revalida processo e endpoint ate o prazo da fase.
      }
      await delay(100);
    }
  })();
  try {
    await withTimeout(polling, PHASE_TIMEOUT_MS, 'KAFKA_WORKER_NOT_READY');
  } finally {
    active = false;
  }
}

function assertWorkerRunning(state, code) {
  if (
    state.outputOverflow ||
    state.child.exitCode !== null ||
    state.child.signalCode !== null
  ) {
    emitWorkerDebug(state);
    throw new ProofError(
      state.outputOverflow ? 'KAFKA_WORKER_OUTPUT_OVERFLOW' : code,
    );
  }
}

function assertWorkerOutputSafe(state, sentinels) {
  if (
    state.outputOverflow ||
    sentinels.some((sentinel) => state.output.includes(sentinel))
  ) {
    emitWorkerDebug(state);
  }
  invariant(!state.outputOverflow, 'KAFKA_WORKER_OUTPUT_OVERFLOW');
  invariant(
    sentinels.every((sentinel) => !state.output.includes(sentinel)),
    'KAFKA_WORKER_PAYLOAD_LEAKED_TO_OUTPUT',
  );
}

async function crashInboxWorker(state) {
  if (
    !state ||
    state.child.exitCode !== null ||
    state.child.signalCode !== null
  ) {
    throw new ProofError('KAFKA_WORKER_NOT_RUNNING_FOR_CRASH');
  }
  state.child.kill('SIGKILL');
  const result = await withTimeout(
    state.closed,
    10_000,
    'KAFKA_WORKER_CRASH_TIMEOUT',
  );
  invariant(result.code !== 0 || result.signal, 'KAFKA_WORKER_CRASH_EXIT_ZERO');
}

async function terminateInboxWorker(state) {
  if (
    !state ||
    state.child.exitCode !== null ||
    state.child.signalCode !== null
  ) {
    return;
  }
  state.child.kill('SIGTERM');
  try {
    await withTimeout(state.closed, 10_000, 'KAFKA_WORKER_STOP_TIMEOUT');
  } catch {
    state.child.kill('SIGKILL');
    await withTimeout(state.closed, 5_000, 'KAFKA_WORKER_KILL_TIMEOUT');
  }
}

async function availablePort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : null;
  await new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  if (!port) throw new ProofError('WORKER_PORT_ALLOCATION_FAILED');
  return port;
}

async function waitForKafkaGroupMember(admin, groupId) {
  let active = true;
  const polling = (async () => {
    while (active) {
      try {
        const result = await admin.describeGroups([groupId]);
        const group = result.groups?.find(
          (candidate) => candidate.groupId === groupId,
        );
        if (group?.state === 'Stable' && group.members?.length > 0) return;
      } catch {
        // O grupo ainda pode estar sendo criado ou rebalanceado.
      }
      await delay(100);
    }
  })();
  try {
    await withTimeout(
      polling,
      PHASE_TIMEOUT_MS,
      'KAFKA_CONSUMER_GROUP_NOT_STABLE',
    );
  } finally {
    active = false;
  }
}

function eventPartitionKey(input) {
  return [
    input.tenantId,
    input.branchId ?? 'global',
    input.aggregateType,
    input.aggregateId,
  ].join(':');
}

function integrationEvent({
  id,
  deliveryId,
  tenantId,
  branchId,
  aggregateId,
  payloadSentinel: sentinel,
}) {
  return {
    envelopeVersion: 2,
    id,
    deliveryId,
    identityVersion: 'delivery-v1',
    tenantId,
    branchId,
    eventType: 'proof.outbox.created',
    eventVersion: 1,
    aggregateType: 'OutboxProof',
    aggregateId,
    payload: { opaque: sentinel, proofVersion: 1 },
    metadata: { source: 'outbox-kafka-process-proof' },
    createdAt: new Date().toISOString(),
  };
}

async function produceIntegrationEvent(producer, key, event) {
  await withTimeout(
    producer.send({
      topic,
      acks: -1,
      messages: [{ key, value: JSON.stringify(event) }],
    }),
    PHASE_TIMEOUT_MS,
    'KAFKA_DIRECT_EVENT_PUBLISH_TIMEOUT',
  );
}

async function produceRawKafkaMessage(producer, key, value) {
  await withTimeout(
    producer.send({ topic, acks: -1, messages: [{ key, value }] }),
    PHASE_TIMEOUT_MS,
    'KAFKA_POISON_PUBLISH_TIMEOUT',
  );
}

function createKafkaRecordObserver(kafka, groupId, targetTopic) {
  const consumer = kafka.consumer({ groupId });
  const joined = deferred();
  const record = deferred();
  const runStarted = deferred();
  consumer.on(consumer.events.GROUP_JOIN, () => joined.resolve());
  const ready = (async () => {
    await consumer.connect();
    await consumer.subscribe({ topic: targetTopic, fromBeginning: true });
    const run = consumer.run({
      eachMessage: async ({ topic: receivedTopic, partition, message }) => {
        record.resolve({
          topic: receivedTopic,
          partition,
          offset: message.offset,
          key: message.key,
          value: message.value,
        });
      },
    });
    runStarted.resolve(run);
    void run.catch((error) => record.reject(error));
    await joined.promise;
  })();
  return {
    consumer,
    ready,
    record: record.promise,
    run: runStarted.promise.then((run) => run),
  };
}

function observeRealtimeInvalidation(subscriber, eventId, sentinels) {
  const observed = deferred();
  let seen = false;
  const listener = (_pattern, channel, message) => {
    const channelText = channel.toString('utf8');
    if (
      !channelText.includes('/realtime') ||
      !message.includes(Buffer.from(eventId, 'utf8'))
    ) {
      return;
    }
    if (
      sentinels.some((sentinel) =>
        message.includes(Buffer.from(sentinel, 'utf8')),
      )
    ) {
      observed.reject(new ProofError('REALTIME_INVALIDATION_LEAKED_PAYLOAD'));
      return;
    }
    seen = true;
    subscriber.off('pmessageBuffer', listener);
    observed.resolve({
      channelRef: sha256(channelText).slice(0, 24),
      messageRef: sha256(message).slice(0, 24),
    });
  };
  subscriber.on('pmessageBuffer', listener);
  return {
    promise: observed.promise.finally(() =>
      subscriber.off('pmessageBuffer', listener),
    ),
    get observed() {
      return seen;
    },
  };
}

async function waitForInboxReceipt(client, consumer, eventId) {
  let active = true;
  const polling = (async () => {
    while (active) {
      const receipt = await client.inboxMessage.findUnique({
        where: { consumer_eventId: { consumer, eventId } },
        select: { id: true, processedAt: true },
      });
      if (receipt?.processedAt instanceof Date) return receipt;
      await delay(50);
    }
  })();
  try {
    return await withTimeout(
      polling,
      PHASE_TIMEOUT_MS,
      'INBOX_RECEIPT_NOT_COMPLETED',
    );
  } finally {
    active = false;
  }
}

function assertSanitizedDeadLetter(record, expected) {
  invariant(record.topic === deadLetterTopic, 'KAFKA_DLQ_TOPIC_MISMATCH');
  invariant(record.partition === 0, 'KAFKA_DLQ_PARTITION_MISMATCH');
  invariant(record.offset === '0', 'KAFKA_DLQ_OFFSET_MISMATCH');
  const serialized = record.value?.toString('utf8') ?? '';
  invariant(
    !serialized.includes(poisonPayloadSentinel) &&
      !serialized.includes(poisonKeySentinel),
    'KAFKA_DLQ_LEAKED_POISON_PAYLOAD',
  );
  let value;
  try {
    value = JSON.parse(serialized);
  } catch {
    throw new ProofError('KAFKA_DLQ_INVALID_JSON');
  }
  invariant(
    value?.schemaVersion === 1 && value.classification === 'invalid-delivery',
    'KAFKA_DLQ_CONTRACT_INVALID',
  );
  invariant(
    value.source?.topic === topic &&
      value.source.partition === 0 &&
      value.source.offset === expected.sourceOffset,
    'KAFKA_DLQ_SOURCE_INVALID',
  );
  invariant(
    value.value?.present === true &&
      value.value.byteLength === expected.poisonValue.byteLength &&
      value.value.sha256 === sha256(expected.poisonValue),
    'KAFKA_DLQ_VALUE_FINGERPRINT_INVALID',
  );
  invariant(
    value.key?.present === true &&
      value.key.byteLength === expected.poisonKey.byteLength &&
      value.key.sha256 === sha256(expected.poisonKey),
    'KAFKA_DLQ_KEY_FINGERPRINT_INVALID',
  );
  invariant(
    /^[a-f0-9]{64}$/.test(value.deliveryFingerprint) &&
      /^[a-f0-9]{64}$/.test(value.reasonFingerprint),
    'KAFKA_DLQ_FINGERPRINT_INVALID',
  );
  invariant(
    record.key?.toString('utf8') === value.deliveryFingerprint,
    'KAFKA_DLQ_KEY_NOT_FINGERPRINT',
  );
}

async function restoreInboxTable(client) {
  if (!inboxTableRenamed) return;
  await client.query(
    `ALTER TABLE "${databaseSchema}"."InboxMessage_process_proof_unavailable" RENAME TO "InboxMessage"`,
  );
  inboxTableRenamed = false;
}

async function startRedisPublishGate(targetUrl) {
  const sessions = new Set();
  let armed = false;
  let intercepted = null;
  const targetPort = targetUrl.port ? Number(targetUrl.port) : 6379;
  const server = createServer((downstream) => {
    const upstream = connectTcp({
      host: targetUrl.hostname,
      port: targetPort,
    });
    const session = {
      downstream,
      upstream,
      buffer: Buffer.alloc(0),
      blocked: false,
    };
    sessions.add(session);
    const close = () => {
      downstream.destroy();
      upstream.destroy();
      sessions.delete(session);
    };
    downstream.on('data', (chunk) => {
      if (session.blocked) return;
      session.buffer = Buffer.concat([session.buffer, chunk]);
      for (;;) {
        const length = respFrameLength(session.buffer);
        if (length === null) return;
        if (length < 1) {
          close();
          return;
        }
        const frame = session.buffer.subarray(0, length);
        session.buffer = session.buffer.subarray(length);
        if (armed && respCommand(frame) === 'PUBLISH') {
          armed = false;
          session.blocked = true;
          downstream.pause();
          intercepted?.resolve();
          continue;
        }
        upstream.write(frame);
      }
    });
    upstream.on('data', (chunk) => downstream.write(chunk));
    downstream.once('error', close);
    upstream.once('error', close);
    downstream.once('close', close);
    upstream.once('close', close);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : null;
  if (!port) {
    server.close();
    throw new ProofError('REDIS_GATE_PORT_ALLOCATION_FAILED');
  }
  const proxyUrl = new URL(targetUrl);
  proxyUrl.hostname = '127.0.0.1';
  proxyUrl.port = String(port);

  return {
    url: proxyUrl.toString(),
    blockNextPublish() {
      if (armed) throw new ProofError('REDIS_GATE_ALREADY_ARMED');
      intercepted = deferred();
      armed = true;
      return intercepted.promise;
    },
    allowPublishes() {
      armed = false;
      for (const session of sessions) {
        if (!session.blocked) continue;
        session.downstream.destroy();
        session.upstream.destroy();
      }
    },
    async close() {
      armed = false;
      for (const session of sessions) {
        session.downstream.destroy();
        session.upstream.destroy();
      }
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

function respFrameLength(buffer, offset = 0) {
  if (offset >= buffer.length) return null;
  const marker = buffer[offset];
  const lineEnd = buffer.indexOf('\r\n', offset + 1, 'utf8');
  if (lineEnd < 0) return null;
  const header = buffer.toString('ascii', offset + 1, lineEnd);
  if (marker === 43 || marker === 45 || marker === 58) {
    return lineEnd + 2 - offset;
  }
  if (marker === 36) {
    const byteLength = Number(header);
    if (!Number.isSafeInteger(byteLength) || byteLength < -1) return -1;
    if (byteLength === -1) return lineEnd + 2 - offset;
    const end = lineEnd + 2 + byteLength + 2;
    if (end > buffer.length) return null;
    if (buffer[end - 2] !== 13 || buffer[end - 1] !== 10) return -1;
    return end - offset;
  }
  if (marker === 42) {
    const count = Number(header);
    if (!Number.isSafeInteger(count) || count < 0) return -1;
    let cursor = lineEnd + 2;
    for (let index = 0; index < count; index += 1) {
      const childLength = respFrameLength(buffer, cursor);
      if (childLength === null) return null;
      if (childLength < 1) return -1;
      cursor += childLength;
    }
    return cursor - offset;
  }
  return -1;
}

function respCommand(frame) {
  if (frame[0] !== 42) return '';
  const arrayHeaderEnd = frame.indexOf('\r\n', 1, 'utf8');
  const bulkStart = arrayHeaderEnd + 2;
  if (arrayHeaderEnd < 0 || frame[bulkStart] !== 36) return '';
  const bulkHeaderEnd = frame.indexOf('\r\n', bulkStart + 1, 'utf8');
  if (bulkHeaderEnd < 0) return '';
  const length = Number(frame.toString('ascii', bulkStart + 1, bulkHeaderEnd));
  if (!Number.isSafeInteger(length) || length < 1) return '';
  return frame
    .toString('utf8', bulkHeaderEnd + 2, bulkHeaderEnd + 2 + length)
    .toUpperCase();
}

async function readConsumerOffset(admin, groupId, targetTopic) {
  const offsets = await admin.fetchOffsets({
    groupId,
    topics: [targetTopic],
  });
  const topicOffsets = offsets.find((entry) => entry.topic === targetTopic);
  const partition = topicOffsets?.partitions?.find(
    (entry) => entry.partition === 0,
  );
  return partition?.offset ?? null;
}

async function fetchConsumerOffset(admin, groupId, targetTopic) {
  return withTimeout(
    readConsumerOffset(admin, groupId, targetTopic),
    PHASE_TIMEOUT_MS,
    'KAFKA_GROUP_OFFSET_FETCH_TIMEOUT',
  );
}

async function waitForConsumerOffset(admin, groupId, targetTopic, expected) {
  let active = true;
  const polling = (async () => {
    while (active) {
      const offset = await readConsumerOffset(admin, groupId, targetTopic);
      if (!active || offset === expected) return;
      await delay(100);
    }
  })();

  try {
    await withTimeout(
      polling,
      PHASE_TIMEOUT_MS,
      'KAFKA_GROUP_OFFSET_NOT_COMMITTED',
    );
  } finally {
    active = false;
  }
}

async function topicPartitionCount(admin, targetTopic) {
  const offsets = await withTimeout(
    admin.fetchTopicOffsets(targetTopic),
    PHASE_TIMEOUT_MS,
    'KAFKA_TOPIC_OFFSET_FETCH_TIMEOUT',
  );
  return offsets.length;
}

async function topicHighOffset(admin, targetTopic) {
  const offsets = await withTimeout(
    admin.fetchTopicOffsets(targetTopic),
    PHASE_TIMEOUT_MS,
    'KAFKA_TOPIC_OFFSET_FETCH_TIMEOUT',
  );
  invariant(offsets.length === 1, 'KAFKA_TOPIC_PARTITION_COUNT_INVALID');
  const partition = offsets[0];
  invariant(partition?.partition === 0, 'KAFKA_TOPIC_PARTITION_INVALID');
  return partition.high;
}

async function assertKafkaRecordDelta(admin, targetTopic, startOffset, delta) {
  const high = await topicHighOffset(admin, targetTopic);
  invariant(
    high === addOffset(startOffset, delta),
    'KAFKA_TOPIC_RECORD_COUNT_INVALID',
  );
}

function addOffset(offset, delta) {
  return (BigInt(offset) + BigInt(delta)).toString();
}

async function deleteConsumerGroupsIdempotently(admin, groups) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      await admin.deleteGroups(groups);
      return;
    } catch (error) {
      const failures = consumerGroupDeleteFailures(error);
      if (failures.length === 0 || failures.some((failure) => !failure.known)) {
        throw error;
      }
      if (failures.every((failure) => failure.missing)) return;
      if (attempt === 99) throw error;
      // Redpanda can report NON_EMPTY_GROUP for a short coordinator turn after
      // the last child has closed. Retry only that explicit transient state;
      // unknown broker failures still fail cleanup immediately.
      await delay(100);
    }
  }
}

function consumerGroupDeleteFailures(error) {
  const failedGroups =
    error && typeof error === 'object' && Array.isArray(error.groups)
      ? error.groups
      : [];
  return failedGroups.map((group) => {
    const missing =
      group?.errorCode === 69 || group?.error?.type === 'GROUP_ID_NOT_FOUND';
    const nonEmpty =
      group?.errorCode === 68 || group?.error?.type === 'NON_EMPTY_GROUP';
    return { missing, known: missing || nonEmpty };
  });
}

async function deleteNamespacedRedisKeys(client, prefix) {
  if (!/^mawall-kafka-proof-[a-f0-9]{24}$/.test(prefix)) {
    throw new ProofError('REDIS_NAMESPACE_UNSAFE');
  }
  let cursor = '0';
  do {
    const [nextCursor, keys] = await client.scan(
      cursor,
      'MATCH',
      `${prefix}:*`,
      'COUNT',
      100,
    );
    cursor = nextCursor;
    if (keys.length > 0) await client.unlink(...keys);
  } while (cursor !== '0');
  const leftovers = await client.keys(`${prefix}:*`);
  invariant(leftovers.length === 0, 'REDIS_NAMESPACE_CLEANUP_INCOMPLETE');
}

async function cleanup() {
  const failures = [];
  await cleanupStep(failures, 'consumer-stop', async () => {
    if (!kafkaConsumer) return;
    await withTimeout(
      kafkaConsumer.stop(),
      10_000,
      'KAFKA_CONSUMER_STOP_TIMEOUT',
    );
    if (kafkaConsumerRun) {
      await withTimeout(
        kafkaConsumerRun.catch(() => undefined),
        10_000,
        'KAFKA_CONSUMER_RUN_STOP_TIMEOUT',
      );
    }
  });
  await cleanupStep(failures, 'consumer-disconnect', async () => {
    if (kafkaConsumer) {
      await withTimeout(
        kafkaConsumer.disconnect(),
        10_000,
        'KAFKA_CONSUMER_DISCONNECT_TIMEOUT',
      );
    }
  });
  await cleanupStep(failures, 'dlq-consumer-stop', async () => {
    if (!deadLetterConsumer) return;
    await withTimeout(
      deadLetterConsumer.stop(),
      10_000,
      'KAFKA_DLQ_CONSUMER_STOP_TIMEOUT',
    );
    if (deadLetterConsumerRun) {
      await withTimeout(
        deadLetterConsumerRun.catch(() => undefined),
        10_000,
        'KAFKA_DLQ_CONSUMER_RUN_STOP_TIMEOUT',
      );
    }
  });
  await cleanupStep(failures, 'dlq-consumer-disconnect', async () => {
    if (deadLetterConsumer) {
      await withTimeout(
        deadLetterConsumer.disconnect(),
        10_000,
        'KAFKA_DLQ_CONSUMER_DISCONNECT_TIMEOUT',
      );
    }
  });
  await cleanupStep(failures, 'inbox-workers-stop', async () => {
    for (const worker of inboxWorkers) await terminateInboxWorker(worker);
  });
  await cleanupStep(failures, 'inbox-table-restore', async () => {
    if (testClient) await restoreInboxTable(testClient);
  });
  await cleanupStep(failures, 'redis-publish-gate-stop', async () => {
    if (redisPublishGate) await redisPublishGate.close();
  });
  await cleanupStep(failures, 'redis-subscriber-stop', async () => {
    if (redisSubscriber) {
      await withTimeout(
        redisSubscriber.quit().catch(() => redisSubscriber.disconnect()),
        5_000,
        'REDIS_SUBSCRIBER_DISCONNECT_TIMEOUT',
      );
    }
  });
  await cleanupStep(failures, 'redis-namespace-cleanup', async () => {
    if (redisClient) {
      await deleteNamespacedRedisKeys(redisClient, redisNamespace);
    }
  });
  await cleanupStep(failures, 'redis-control-stop', async () => {
    if (redisClient) {
      await withTimeout(
        redisClient.quit().catch(() => redisClient.disconnect()),
        5_000,
        'REDIS_CONTROL_DISCONNECT_TIMEOUT',
      );
    }
  });
  await cleanupStep(failures, 'direct-producer-disconnect', async () => {
    if (directProducer) {
      await withTimeout(
        directProducer.disconnect(),
        10_000,
        'KAFKA_DIRECT_PRODUCER_DISCONNECT_TIMEOUT',
      );
    }
  });
  await cleanupStep(failures, 'relay-stop', async () => {
    if (relay) await relay.onModuleDestroy();
  });
  await cleanupStep(failures, 'publisher-disconnect', async () => {
    if (publisher) {
      await withTimeout(
        publisher.onModuleDestroy(),
        10_000,
        'KAFKA_PUBLISHER_DISCONNECT_TIMEOUT',
      );
    }
  });
  await cleanupStep(failures, 'relay-inflight-settle', async () => {
    const operation = relayOperation;
    if (!operation) return;
    await withTimeout(
      operation.catch(() => undefined),
      5_000,
      'OUTBOX_RELAY_INFLIGHT_STOP_TIMEOUT',
    );
  });
  await cleanupStep(failures, 'consumer-group-delete', async () => {
    const groups = [
      ...new Set([
        ...(consumerGroupJoined ? [consumerGroup] : []),
        ...(inboxConsumerGroupJoined ? [inboxConsumerGroup] : []),
        ...(deadLetterConsumer ? [deadLetterObserverGroup] : []),
      ]),
    ];
    if (
      kafkaAdmin &&
      groups.length > 0 &&
      typeof kafkaAdmin.deleteGroups === 'function'
    ) {
      await withTimeout(
        deleteConsumerGroupsIdempotently(kafkaAdmin, groups),
        15_000,
        'KAFKA_CONSUMER_GROUP_DELETE_TIMEOUT',
      );
      consumerGroupJoined = false;
      inboxConsumerGroupJoined = false;
    }
  });
  await cleanupStep(failures, 'topic-delete', async () => {
    if (kafkaAdmin) {
      const topics = [
        ...(sourceTopicCreated ? [topic] : []),
        ...(deadLetterTopicCreated ? [deadLetterTopic] : []),
      ];
      if (topics.length === 0) return;
      await withTimeout(
        kafkaAdmin.deleteTopics({ topics, timeout: 15_000 }),
        20_000,
        'KAFKA_TOPIC_DELETE_TIMEOUT',
      );
      sourceTopicCreated = false;
      deadLetterTopicCreated = false;
    }
  });
  await cleanupStep(failures, 'admin-disconnect', async () => {
    if (kafkaAdmin) {
      await withTimeout(
        kafkaAdmin.disconnect(),
        10_000,
        'KAFKA_ADMIN_DISCONNECT_TIMEOUT',
      );
    }
  });
  await cleanupStep(failures, 'prisma-disconnect', async () => {
    if (prisma) {
      await withTimeout(
        prisma.onModuleDestroy(),
        10_000,
        'PRISMA_DISCONNECT_TIMEOUT',
      );
    }
  });
  await cleanupStep(failures, 'test-database-disconnect', async () => {
    if (testClient) {
      await withTimeout(
        testClient.end(),
        10_000,
        'DATABASE_TEST_CLIENT_DISCONNECT_TIMEOUT',
      );
    }
  });
  await cleanupStep(failures, 'database-drop', async () => {
    if (adminClient && databaseCreated) {
      invariant(
        /^mawall_test_outbox_kafka_[a-f0-9]{24}$/.test(disposableDatabase),
        'UNSAFE_DISPOSABLE_DATABASE_NAME',
      );
      await withTimeout(
        adminClient.query(
          `DROP DATABASE IF EXISTS "${disposableDatabase}" WITH (FORCE)`,
        ),
        15_000,
        'DATABASE_DROP_TIMEOUT',
      );
      const remaining = await withTimeout(
        adminClient.query(
          'SELECT datname FROM pg_database WHERE datname = $1',
          [disposableDatabase],
        ),
        5_000,
        'DATABASE_DROP_VERIFY_TIMEOUT',
      );
      invariant(remaining.rowCount === 0, 'DATABASE_DROP_INCOMPLETE');
      databaseCreated = false;
    }
  });
  await cleanupStep(failures, 'admin-database-disconnect', async () => {
    if (adminClient) {
      await withTimeout(
        adminClient.end(),
        10_000,
        'DATABASE_ADMIN_DISCONNECT_TIMEOUT',
      );
    }
  });
  return failures;
}

async function cleanupStep(failures, component, operation) {
  try {
    await operation();
  } catch (error) {
    failures.push({ component, ...safeErrorIdentity(error) });
  }
}

function runPrismaMigrate(environment, timeoutMs) {
  const prismaEntrypoint = require.resolve('prisma/build/index.js');
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [prismaEntrypoint, 'migrate', 'deploy'],
      {
        cwd: API_DIRECTORY,
        env: environment,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let output = '';
    const append = (chunk) => {
      output += chunk.toString('utf8');
      if (output.length > PROCESS_OUTPUT_LIMIT) {
        output = output.slice(-PROCESS_OUTPUT_LIMIT);
      }
    };
    child.stdout?.on('data', append);
    child.stderr?.on('data', append);

    let timedOut = false;
    let forceTimer;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      forceTimer = setTimeout(() => child.kill('SIGKILL'), 3_000);
      forceTimer.unref?.();
    }, timeoutMs);
    timer.unref?.();

    child.once('error', (error) => {
      clearTimeout(timer);
      clearTimeout(forceTimer);
      reject(error);
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      clearTimeout(forceTimer);
      if (timedOut) reject(new ProofError('DATABASE_MIGRATION_TIMEOUT'));
      else if (code === 0) resolve();
      else {
        if (process.env.PROCESS_PROOF_DEBUG_WORKER === 'true') {
          console.error(
            JSON.stringify({
              event: 'outbox_kafka_migration_debug',
              output: redactWorkerDebugOutput(output),
            }),
          );
        }
        reject(new ProofError('DATABASE_MIGRATION_FAILED'));
      }
    });
  });
}

function withTimeout(promise, timeoutMs, code) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new ProofError(code)), timeoutMs);
      timer.unref?.();
    }),
  ]).finally(() => clearTimeout(timer));
}

function deferred() {
  let resolve;
  let reject;
  let settled = false;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = (value) => {
      if (settled) return;
      settled = true;
      resolvePromise(value);
    };
    reject = (error) => {
      if (settled) return;
      settled = true;
      rejectPromise(error);
    };
  });
  // The proof may fail in another phase before it reaches the explicit await.
  // Keep rejections observed while preserving the original promise outcome.
  void promise.catch(() => undefined);
  return { promise, resolve, reject };
}

function headerText(value) {
  if (Array.isArray(value)) value = value[0];
  if (Buffer.isBuffer(value)) return value.toString('utf8');
  return typeof value === 'string' ? value : null;
}

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function invariant(condition, code) {
  if (!condition) throw new ProofError(code);
}

function safeCounter(value) {
  return Number.isSafeInteger(value) && value >= 0 && value <= 999
    ? String(value)
    : 'X';
}

function recordRuntimeWarning(warning) {
  if (warning?.name === 'TimeoutNegativeWarning') {
    negativeTimerWarnings += 1;
  }
}

function nonZeroHex(bytes) {
  for (;;) {
    const value = randomBytes(bytes).toString('hex');
    if (!/^0+$/.test(value)) return value;
  }
}

function distinctNonZeroHex(bytes, excluded) {
  for (;;) {
    const value = nonZeroHex(bytes);
    if (value !== excluded) return value;
  }
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function safeFailure(failedStage, error) {
  return { stage: failedStage, ...safeErrorIdentity(error) };
}

function safeErrorIdentity(error) {
  const candidate = error && typeof error === 'object' ? error : {};
  const errorType =
    typeof candidate.name === 'string' &&
    /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(candidate.name)
      ? candidate.name
      : 'Error';
  const rawCode =
    candidate instanceof ProofError ? candidate.proofCode : candidate.code;
  const errorCode =
    typeof rawCode === 'string'
      ? rawCode.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 96)
      : undefined;
  const proofDetails =
    candidate instanceof ProofError &&
    isSafeProofDetails(candidate.proofDetails)
      ? candidate.proofDetails
      : undefined;
  return {
    errorType,
    ...(errorCode ? { errorCode } : {}),
    ...(proofDetails ? { details: proofDetails } : {}),
  };
}

function isSafeProofDetails(value) {
  if (!isPlainObject(value)) return false;
  return Object.values(value).every(
    (entry) => typeof entry === 'boolean' || Number.isSafeInteger(entry),
  );
}
