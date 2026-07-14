import { fork, spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const API_DIRECTORY = fileURLToPath(new URL('../', import.meta.url));
const DIST_DIRECTORY = fileURLToPath(new URL('../dist/', import.meta.url));
const REQUIRED_BUILD_FILES = [
  'database/prisma.service.js',
  'domain-events/domain-events.service.js',
  'domain-events/inbox.service.js',
  'domain-events/kafka-integration-event-publisher.js',
  'domain-events/outbox.service.js',
  'observability/metrics.service.js',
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
const PHASE_TIMEOUT_MS = 30_000;
const MIGRATION_TIMEOUT_MS = 90_000;
const PROCESS_OUTPUT_LIMIT = 64 * 1024;

class ProofError extends Error {
  constructor(proofCode) {
    super('Outbox Kafka process proof failed');
    this.name = 'ProofError';
    this.proofCode = proofCode;
  }
}

const runId = randomUUID().replaceAll('-', '').slice(0, 24);
const schema = `mawall_test_outbox_kafka_${runId}`;
const topic = `mawall.outbox.proof.${runId}`;
const consumerGroup = `mawall-outbox-proof-${runId}`;
const inboxConsumerGroup = `mawall-inbox-proof-${runId}`;
const inboxConsumer = 'proof.outbox-v1';
const inboxEffect = `inbox-kafka-effect-${runId}`;
const partitionKey = `outbox-proof:${runId}`;
const payloadSentinel = `OUTBOX_PAYLOAD_MUST_NOT_APPEAR_${runId}`;
const traceId = nonZeroHex(16);
const spanId = nonZeroHex(8);
const producerSpanId = distinctNonZeroHex(8, spanId);
const traceparent = `00-${traceId}-${spanId}-01`;
const producerTraceparent = `00-${traceId}-${producerSpanId}-01`;

let stage = 'configuration';
let failure = null;
let cleanupFailures = [];
let proofResult = null;
let adminDatabaseUrl;
let isolatedDatabaseUrl;
let adminClient;
let prisma;
let publisher;
let relay;
let relayOperation = null;
let kafkaAdmin;
let kafkaConsumer;
let kafkaConsumerRun;
let topicCreated = false;
let consumerGroupJoined = false;
let inboxConsumerChildStarted = false;
let inboxCrashChild;
let inboxRecoveryChild;
let schemaCreated = false;
let negativeTimerWarnings = 0;

process.on('warning', recordRuntimeWarning);

try {
  const baseDatabaseUrl = requiredDatabaseUrl();
  const brokers = requiredSafeKafkaBrokers();
  const kafkaSsl = requiredPlaintextKafka();
  assertBuildExists();

  adminDatabaseUrl = new URL(baseDatabaseUrl);
  adminDatabaseUrl.searchParams.delete('schema');
  adminDatabaseUrl.searchParams.delete('options');
  isolatedDatabaseUrl = new URL(adminDatabaseUrl);
  isolatedDatabaseUrl.searchParams.set('schema', schema);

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
    TraceFlags,
    kafkaLogLevel,
    otelTrace,
  } = dependencies;

  stage = 'database-schema';
  adminClient = new Client({ connectionString: adminDatabaseUrl.toString() });
  await withTimeout(
    adminClient.connect(),
    PHASE_TIMEOUT_MS,
    'DATABASE_CONNECT_TIMEOUT',
  );
  await withTimeout(
    adminClient.query(`CREATE SCHEMA "${schema}"`),
    PHASE_TIMEOUT_MS,
    'DATABASE_SCHEMA_CREATE_TIMEOUT',
  );
  schemaCreated = true;

  stage = 'database-migrations';
  await runPrismaMigrate(
    {
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_URL: isolatedDatabaseUrl.toString(),
    },
    MIGRATION_TIMEOUT_MS,
  );

  const runtimeConfig = new ConfigService({
    NODE_ENV: 'test',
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
  prisma = new PrismaService(runtimeConfig);
  await withTimeout(
    prisma.onModuleInit(),
    PHASE_TIMEOUT_MS,
    'PRISMA_CONNECT_TIMEOUT',
  );

  stage = 'database-scope';
  const [databaseScope] = await prisma.$queryRaw`
    SELECT current_schema() AS "schema"
  `;
  invariant(
    databaseScope?.schema === schema,
    'DATABASE_SEARCH_PATH_NOT_ISOLATED',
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
  const created = await withTimeout(
    kafkaAdmin.createTopics({
      waitForLeaders: true,
      timeout: 15_000,
      topics: [{ topic, numPartitions: 1, replicationFactor: 1 }],
    }),
    PHASE_TIMEOUT_MS,
    'KAFKA_TOPIC_CREATE_TIMEOUT',
  );
  invariant(created, 'KAFKA_TOPIC_NOT_CREATED');
  topicCreated = true;

  stage = 'kafka-consumer';
  const consumedEnvelope = deferred();
  const consumerJoined = deferred();
  let expectedEventId = null;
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
  await kafkaConsumer.subscribe({ topic, fromBeginning: true });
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
  const tenant = await prisma.tenant.create({
    data: {
      name: 'Outbox Kafka process proof',
      slug: `outbox-kafka-proof-${runId}`,
    },
  });
  const branch = await prisma.branch.create({
    data: {
      tenantId: tenant.id,
      name: 'Outbox Kafka proof branch',
      slug: `outbox-kafka-proof-${runId}`,
    },
  });
  const domainEvents = new DomainEventsService(prisma, runtimeConfig);
  const recorded = await withSyntheticActiveSpan(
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
        aggregateId: `outbox-proof-${runId}`,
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
  );
  invariant(recorded, 'DOMAIN_EVENT_WAS_NOT_RECORDED');
  expectedEventId = recorded.outboxEvent.id;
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
  const failed = await prisma.outboxEvent.findUnique({
    where: { id: expectedEventId },
    select: {
      status: true,
      attempts: true,
      lastError: true,
      lockedAt: true,
      lockedBy: true,
      publishedAt: true,
    },
  });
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
  await prisma.outboxEvent.update({
    where: { id: expectedEventId },
    data: { availableAt: new Date(0) },
  });

  stage = 'inbox-crash-consumer-start';
  inboxCrashChild = startInboxConsumerChild({
    mode: 'crash-before-ack',
    brokers,
    databaseUrl: isolatedDatabaseUrl.toString(),
    eventId: expectedEventId,
  });
  await withTimeout(
    inboxCrashChild.ready,
    PHASE_TIMEOUT_MS,
    'INBOX_CRASH_CONSUMER_READY_TIMEOUT',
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
  await assertSingleKafkaRecord(kafkaAdmin, topic);
  invariant(matchingDeliveries === 1, 'KAFKA_DELIVERY_COUNT_INVALID');
  invariant(
    consumed.envelope?.id === expectedEventId,
    'KAFKA_EVENT_ID_MISMATCH',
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

  stage = 'inbox-crash-before-kafka-ack';
  const crashResult = await withTimeout(
    inboxCrashChild.completed,
    PHASE_TIMEOUT_MS,
    'INBOX_CRASH_CONSUMER_RESULT_TIMEOUT',
  );
  assertInboxChildResult(crashResult, {
    mode: 'crash-before-ack',
    outcome: 'processed',
    handlerCalls: 1,
    offsetCommitted: false,
    eventId: expectedEventId,
    payloadSentinel,
  });
  const offsetBeforeRecovery = await fetchConsumerOffset(
    kafkaAdmin,
    inboxConsumerGroup,
    topic,
  );
  invariant(
    offsetBeforeRecovery !== '1',
    'INBOX_CRASH_CONSUMER_COMMITTED_OFFSET',
  );
  const [receiptsAfterCrash, effectsAfterCrash] = await Promise.all([
    prisma.inboxMessage.count({
      where: { consumer: inboxConsumer, eventId: expectedEventId },
    }),
    prisma.operationalMetricSnapshot.count({
      where: { riskLevel: inboxEffect },
    }),
  ]);
  invariant(receiptsAfterCrash === 1, 'INBOX_CRASH_RECEIPT_COUNT_INVALID');
  invariant(effectsAfterCrash === 1, 'INBOX_CRASH_EFFECT_COUNT_INVALID');

  stage = 'inbox-recovery-consumer-start';
  inboxRecoveryChild = startInboxConsumerChild({
    mode: 'commit-after-duplicate',
    brokers,
    databaseUrl: isolatedDatabaseUrl.toString(),
    eventId: expectedEventId,
  });
  await withTimeout(
    inboxRecoveryChild.ready,
    PHASE_TIMEOUT_MS,
    'INBOX_RECOVERY_CONSUMER_READY_TIMEOUT',
  );
  const recoveryResult = await withTimeout(
    inboxRecoveryChild.completed,
    PHASE_TIMEOUT_MS,
    'INBOX_RECOVERY_CONSUMER_RESULT_TIMEOUT',
  );
  assertInboxChildResult(recoveryResult, {
    mode: 'commit-after-duplicate',
    outcome: 'duplicate',
    handlerCalls: 0,
    offsetCommitted: true,
    eventId: expectedEventId,
    payloadSentinel,
  });
  await waitForConsumerOffset(kafkaAdmin, inboxConsumerGroup, topic, '1');
  const [inboxReceipts, inboxEffects] = await Promise.all([
    prisma.inboxMessage.count({
      where: { consumer: inboxConsumer, eventId: expectedEventId },
    }),
    prisma.operationalMetricSnapshot.count({
      where: { riskLevel: inboxEffect },
    }),
  ]);
  invariant(inboxReceipts === 1, 'INBOX_RECEIPT_COUNT_INVALID');
  invariant(inboxEffects === 1, 'INBOX_EFFECT_COUNT_INVALID');

  const published = await prisma.outboxEvent.findUnique({
    where: { id: expectedEventId },
    select: {
      status: true,
      attempts: true,
      lastError: true,
      lockedAt: true,
      lockedBy: true,
      publishedAt: true,
    },
  });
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
    inboxEffects,
    lateRedeliveryDeduplicated: true,
    traceparentCanonical: true,
    producerTraceContinued: true,
    payloadAbsentFromFailureOutput: true,
  };
} catch (error) {
  failure = safeFailure(stage, error);
} finally {
  cleanupFailures = await cleanup();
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

function loadDependencies() {
  require('reflect-metadata');
  const { ConfigService } = require('@nestjs/config');
  const { TraceFlags, trace: otelTrace } = require('@opentelemetry/api');
  const { Kafka, logLevel: kafkaLogLevel } = require('kafkajs');
  const { Client } = require('pg');
  const { PrismaService } = require('../dist/database/prisma.service.js');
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
  const operation = relay.flushPending(limit);
  relayOperation = operation;
  try {
    return await operation;
  } finally {
    if (relayOperation === operation) relayOperation = null;
  }
}

function startInboxConsumerChild({ mode, brokers, databaseUrl, eventId }) {
  const ready = deferred();
  const result = deferred();
  const closed = deferred();
  const expectedEventRef = sha256(eventId).slice(0, 24);
  let output = '';
  let outputOverflow = false;

  const inheritedEnvironment = {};
  for (const name of ['SystemRoot', 'WINDIR', 'PATH', 'TEMP', 'TMP']) {
    if (process.env[name]) inheritedEnvironment[name] = process.env[name];
  }
  const child = fork(
    join(API_DIRECTORY, 'test/inbox-kafka-consumer-process.mjs'),
    [],
    {
      cwd: API_DIRECTORY,
      env: {
        ...inheritedEnvironment,
        NODE_ENV: 'test',
        INBOX_PROOF_MODE: mode,
        INBOX_PROOF_DATABASE_URL: databaseUrl,
        INBOX_PROOF_KAFKA_BROKERS: brokers.join(','),
        INBOX_PROOF_KAFKA_SSL: 'false',
        INBOX_PROOF_TOPIC: topic,
        INBOX_PROOF_GROUP_ID: inboxConsumerGroup,
        INBOX_PROOF_CONSUMER: inboxConsumer,
        INBOX_PROOF_EFFECT: inboxEffect,
        INBOX_PROOF_EVENT_ID: eventId,
      },
      execArgv: [],
      serialization: 'json',
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      windowsHide: true,
    },
  );
  inboxConsumerChildStarted = true;

  const appendOutput = (chunk) => {
    if (outputOverflow) return;
    const value = chunk.toString('utf8');
    if (
      Buffer.byteLength(output, 'utf8') + Buffer.byteLength(value, 'utf8') >
      PROCESS_OUTPUT_LIMIT
    ) {
      outputOverflow = true;
      result.reject(new ProofError('INBOX_CHILD_OUTPUT_OVERFLOW'));
      child.kill('SIGKILL');
      return;
    }
    output += value;
  };
  child.stdout?.on('data', appendOutput);
  child.stderr?.on('data', appendOutput);

  child.on('message', (message) => {
    if (!isPlainObject(message)) {
      result.reject(new ProofError('INBOX_CHILD_IPC_INVALID'));
      return;
    }
    if (
      message.event === 'inbox_consumer_ready' &&
      message.mode === mode &&
      message.eventRef === expectedEventRef
    ) {
      ready.resolve(message);
      return;
    }
    if (
      message.event === 'inbox_consumer_result' &&
      message.mode === mode &&
      message.eventRef === expectedEventRef
    ) {
      result.resolve(message);
      return;
    }
    if (message.event === 'inbox_consumer_failed') {
      const safeCode =
        typeof message.errorCode === 'string' &&
        /^[A-Za-z0-9_.-]{1,96}$/.test(message.errorCode)
          ? message.errorCode
          : 'INBOX_CHILD_FAILED';
      const error = new ProofError(`INBOX_CHILD_${safeCode}`);
      ready.reject(error);
      result.reject(error);
      return;
    }
    result.reject(new ProofError('INBOX_CHILD_IPC_UNEXPECTED'));
  });
  child.once('error', () => {
    const error = new ProofError('INBOX_CHILD_PROCESS_ERROR');
    ready.reject(error);
    result.reject(error);
    closed.resolve();
  });
  child.once('close', (code, signal) => {
    if (code !== 0) {
      const suffix = Number.isInteger(code)
        ? `CODE_${safeCounter(code)}`
        : signal
          ? 'SIGNAL'
          : 'UNKNOWN';
      const error = new ProofError(`INBOX_CHILD_EXIT_${suffix}`);
      ready.reject(error);
      result.reject(error);
    }
    closed.resolve();
  });

  return {
    child,
    ready: ready.promise,
    closed: closed.promise,
    completed: Promise.all([result.promise, closed.promise]).then(
      ([message]) => ({ message, output, outputOverflow }),
    ),
  };
}

function assertInboxChildResult(actual, expected) {
  invariant(!actual.outputOverflow, 'INBOX_CHILD_OUTPUT_OVERFLOW');
  invariant(
    !actual.output.includes(expected.payloadSentinel),
    'INBOX_CHILD_PAYLOAD_LEAKED_TO_OUTPUT',
  );
  const message = actual.message;
  invariant(isPlainObject(message), 'INBOX_CHILD_RESULT_INVALID');
  invariant(message.mode === expected.mode, 'INBOX_CHILD_MODE_MISMATCH');
  invariant(
    message.eventRef === sha256(expected.eventId).slice(0, 24),
    'INBOX_CHILD_EVENT_REF_MISMATCH',
  );
  invariant(
    message.outcome === expected.outcome,
    'INBOX_CHILD_OUTCOME_MISMATCH',
  );
  invariant(
    message.handlerCalls === expected.handlerCalls,
    'INBOX_CHILD_HANDLER_COUNT_MISMATCH',
  );
  invariant(
    message.offsetCommitted === expected.offsetCommitted,
    'INBOX_CHILD_OFFSET_COMMIT_MISMATCH',
  );
  invariant(
    message.negativeTimerWarnings === 0,
    'INBOX_CHILD_NEGATIVE_TIMER_WARNING',
  );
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

async function assertSingleKafkaRecord(admin, targetTopic) {
  const offsets = await withTimeout(
    admin.fetchTopicOffsets(targetTopic),
    PHASE_TIMEOUT_MS,
    'KAFKA_TOPIC_OFFSET_FETCH_TIMEOUT',
  );
  invariant(offsets.length === 1, 'KAFKA_TOPIC_PARTITION_COUNT_INVALID');
  const partition = offsets[0];
  invariant(partition?.partition === 0, 'KAFKA_TOPIC_PARTITION_INVALID');
  invariant(
    partition.low === '0' && partition.high === '1',
    'KAFKA_TOPIC_RECORD_COUNT_INVALID',
  );
}

async function terminateInboxChild(handle) {
  if (!handle || handle.child.exitCode !== null || handle.child.signalCode) {
    return;
  }
  handle.child.kill('SIGTERM');
  try {
    await withTimeout(handle.closed, 5_000, 'INBOX_CHILD_STOP_TIMEOUT');
  } catch {
    handle.child.kill('SIGKILL');
    await withTimeout(handle.closed, 5_000, 'INBOX_CHILD_KILL_TIMEOUT');
  }
}

async function deleteConsumerGroupsIdempotently(admin, groups) {
  try {
    await admin.deleteGroups(groups);
  } catch (error) {
    if (isOnlyMissingConsumerGroups(error)) return;
    throw error;
  }
}

function isOnlyMissingConsumerGroups(error) {
  const failedGroups =
    error && typeof error === 'object' && Array.isArray(error.groups)
      ? error.groups
      : null;
  return Boolean(
    failedGroups?.length > 0 &&
    failedGroups.every(
      (group) =>
        group?.errorCode === 69 || group?.error?.type === 'GROUP_ID_NOT_FOUND',
    ),
  );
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
  await cleanupStep(failures, 'inbox-crash-child-stop', async () => {
    await terminateInboxChild(inboxCrashChild);
  });
  await cleanupStep(failures, 'inbox-recovery-child-stop', async () => {
    await terminateInboxChild(inboxRecoveryChild);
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
        ...(inboxConsumerChildStarted ? [inboxConsumerGroup] : []),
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
      inboxConsumerChildStarted = false;
    }
  });
  await cleanupStep(failures, 'topic-delete', async () => {
    if (kafkaAdmin && topicCreated) {
      await withTimeout(
        kafkaAdmin.deleteTopics({ topics: [topic], timeout: 15_000 }),
        20_000,
        'KAFKA_TOPIC_DELETE_TIMEOUT',
      );
      topicCreated = false;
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
  await cleanupStep(failures, 'schema-drop', async () => {
    if (adminClient && schemaCreated) {
      await withTimeout(
        adminClient.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`),
        15_000,
        'DATABASE_SCHEMA_DROP_TIMEOUT',
      );
      schemaCreated = false;
    }
  });
  await cleanupStep(failures, 'database-disconnect', async () => {
    if (adminClient) {
      await withTimeout(
        adminClient.end(),
        10_000,
        'DATABASE_DISCONNECT_TIMEOUT',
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
      else reject(new ProofError('DATABASE_MIGRATION_FAILED'));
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
  return { errorType, ...(errorCode ? { errorCode } : {}) };
}
