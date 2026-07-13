import { spawn } from 'node:child_process';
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
  'domain-events/kafka-integration-event-publisher.js',
  'domain-events/outbox.service.js',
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
let kafkaAdmin;
let kafkaConsumer;
let kafkaConsumerRun;
let topicCreated = false;
let consumerGroupJoined = false;
let schemaCreated = false;
let negativeTimerWarnings = 0;

process.on('warning', recordRuntimeWarning);

try {
  const baseDatabaseUrl = requiredDatabaseUrl();
  const brokers = requiredSafeKafkaBrokers();
  const kafkaSsl = booleanEnvironment('KAFKA_SSL', false);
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
      consumedEnvelope.resolve({
        envelope,
        key: message.key?.toString('utf8') ?? null,
        traceparent: headerText(message.headers?.traceparent),
      });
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
  const relay = new OutboxService(prisma, runtimeConfig, publisher);
  const capturedFailure = await captureProcessOutput(() =>
    relay.flushPending(1),
  );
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

  stage = 'publisher-recovery';
  await withTimeout(
    publisher.onModuleInit(),
    PHASE_TIMEOUT_MS,
    'KAFKA_PUBLISHER_CONNECT_TIMEOUT',
  );
  const recovered = await withTimeout(
    relay.flushPending(1),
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
  await delay(250);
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

function booleanEnvironment(name, fallback) {
  const value = process.env[name]?.trim().toLowerCase();
  if (!value) return fallback;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new ProofError(`${name}_INVALID`);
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
  await cleanupStep(failures, 'publisher-disconnect', async () => {
    if (publisher) {
      await withTimeout(
        publisher.onModuleDestroy(),
        10_000,
        'KAFKA_PUBLISHER_DISCONNECT_TIMEOUT',
      );
    }
  });
  await cleanupStep(failures, 'consumer-group-delete', async () => {
    if (
      kafkaAdmin &&
      consumerGroupJoined &&
      typeof kafkaAdmin.deleteGroups === 'function'
    ) {
      await withTimeout(
        kafkaAdmin.deleteGroups([consumerGroup]),
        15_000,
        'KAFKA_CONSUMER_GROUP_DELETE_TIMEOUT',
      );
      consumerGroupJoined = false;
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
