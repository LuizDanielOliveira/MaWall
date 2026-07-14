import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';

const require = createRequire(import.meta.url);
const SAFE_KAFKA_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  'kafka',
  'redpanda',
]);
const LOCAL_DATABASE_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  'postgres',
]);
const PHASE_TIMEOUT_MS = 45_000;

class ProofError extends Error {
  constructor(proofCode) {
    super('Inbox Kafka child proof failed');
    this.name = 'ProofError';
    this.proofCode = proofCode;
  }
}

const mode = requiredMode();
const eventId = requiredText('INBOX_PROOF_EVENT_ID', 192);
const eventRef = sha256(eventId).slice(0, 24);
const topic = requiredPattern(
  'INBOX_PROOF_TOPIC',
  /^mawall\.outbox\.proof\.[a-z0-9]{24}$/,
);
const groupId = requiredPattern(
  'INBOX_PROOF_GROUP_ID',
  /^mawall-inbox-proof-[a-z0-9]{24}$/,
);
const inboxConsumer = requiredPattern(
  'INBOX_PROOF_CONSUMER',
  /^[a-z][a-z0-9._-]{2,127}$/,
);
const inboxEffect = requiredPattern(
  'INBOX_PROOF_EFFECT',
  /^inbox-kafka-effect-[a-z0-9]{24}$/,
);
const databaseUrl = requiredDatabaseUrl();
const brokers = requiredSafeKafkaBrokers();
const kafkaSsl = requiredPlaintextKafka();

let prisma;
let consumer;
let consumerRun;
let negativeTimerWarnings = 0;
let readySent = false;
let resultSent = false;

process.on('warning', (warning) => {
  if (warning?.name === 'TimeoutNegativeWarning') negativeTimerWarnings += 1;
});

try {
  require('reflect-metadata');
  const { ConfigService } = require('@nestjs/config');
  const { Kafka, logLevel } = require('kafkajs');
  const { PrismaService } = require('../dist/database/prisma.service.js');
  const { InboxService } = require('../dist/domain-events/inbox.service.js');
  const {
    MetricsService,
  } = require('../dist/observability/metrics.service.js');

  const runtimeConfig = new ConfigService({
    NODE_ENV: 'test',
    DATABASE_URL: databaseUrl.toString(),
    DATABASE_POOL_SIZE: 2,
  });
  runtimeConfig.skipProcessEnv = true;
  prisma = new PrismaService(runtimeConfig);
  await withTimeout(
    prisma.onModuleInit(),
    PHASE_TIMEOUT_MS,
    'PRISMA_CONNECT_TIMEOUT',
  );
  const [scope] = await prisma.$queryRaw`SELECT current_schema() AS "schema"`;
  invariant(
    scope?.schema === databaseUrl.searchParams.get('schema'),
    'DATABASE_SEARCH_PATH_NOT_ISOLATED',
  );

  const kafka = new Kafka({
    clientId: `mawall-inbox-${mode}-${eventRef}`,
    brokers,
    ssl: kafkaSsl,
    logLevel: logLevel.NOTHING,
    connectionTimeout: 5_000,
    requestTimeout: 10_000,
    retry: { initialRetryTime: 100, retries: 5 },
  });
  consumer = kafka.consumer({
    groupId,
    sessionTimeout: 8_000,
    heartbeatInterval: 1_000,
  });
  const joined = deferred();
  const completed = deferred();
  consumer.on(consumer.events.GROUP_JOIN, () => joined.resolve());
  await withTimeout(
    consumer.connect(),
    PHASE_TIMEOUT_MS,
    'KAFKA_CONSUMER_CONNECT_TIMEOUT',
  );
  await consumer.subscribe({ topic, fromBeginning: true });

  const inbox = new InboxService(prisma, new MetricsService());
  let handling = false;
  let handlerCalls = 0;
  consumerRun = consumer.run({
    autoCommit: false,
    eachMessage: async ({
      topic: receivedTopic,
      partition,
      message,
      heartbeat,
    }) => {
      invariant(!handling, 'KAFKA_UNEXPECTED_ADDITIONAL_DELIVERY');
      handling = true;
      try {
        invariant(receivedTopic === topic, 'KAFKA_TOPIC_MISMATCH');
        invariant(partition === 0, 'KAFKA_PARTITION_MISMATCH');
        invariant(message.offset === '0', 'KAFKA_OFFSET_MISMATCH');
        const envelope = parseEnvelope(message.value);
        invariant(envelope.id === eventId, 'KAFKA_EVENT_ID_MISMATCH');
        const partitionKey = message.key?.toString('utf8') ?? '';
        invariant(partitionKey.length > 0, 'KAFKA_PARTITION_KEY_MISSING');
        await heartbeat();
        const result = await inbox.process(
          {
            consumer: inboxConsumer,
            topic: receivedTopic,
            partitionKey,
            event: envelope,
          },
          async (tx, event) => {
            handlerCalls += 1;
            invariant(
              typeof event.branchId === 'string',
              'INBOX_BRANCH_REQUIRED',
            );
            return tx.operationalMetricSnapshot.create({
              data: {
                tenantId: event.tenantId,
                branchId: event.branchId,
                riskLevel: inboxEffect,
              },
            });
          },
        );
        let offsetCommitted = false;
        if (mode === 'commit-after-duplicate') {
          invariant(result.outcome === 'duplicate', 'INBOX_DUPLICATE_EXPECTED');
          invariant(handlerCalls === 0, 'INBOX_DUPLICATE_HANDLER_EXECUTED');
          await consumer.commitOffsets([
            {
              topic: receivedTopic,
              partition,
              offset: (BigInt(message.offset) + 1n).toString(),
            },
          ]);
          offsetCommitted = true;
        } else {
          invariant(result.outcome === 'processed', 'INBOX_PROCESS_EXPECTED');
          invariant(handlerCalls === 1, 'INBOX_HANDLER_COUNT_INVALID');
        }
        await heartbeat();
        completed.resolve({
          outcome: result.outcome,
          handlerCalls,
          offsetCommitted,
        });
      } catch (error) {
        completed.reject(error);
        throw error;
      }
    },
  });
  void consumerRun.catch((error) => completed.reject(error));

  await withTimeout(
    joined.promise,
    PHASE_TIMEOUT_MS,
    'KAFKA_CONSUMER_GROUP_JOIN_TIMEOUT',
  );
  send({ event: 'inbox_consumer_ready', mode, eventRef });
  readySent = true;

  const result = await withTimeout(
    completed.promise,
    PHASE_TIMEOUT_MS,
    'KAFKA_DELIVERY_TIMEOUT',
  );
  await delay(0);
  invariant(negativeTimerWarnings === 0, 'KAFKA_NEGATIVE_TIMER_WARNING');

  const message = {
    event: 'inbox_consumer_result',
    mode,
    eventRef,
    outcome: result.outcome,
    handlerCalls: result.handlerCalls,
    offsetCommitted: result.offsetCommitted,
    negativeTimerWarnings,
  };
  resultSent = true;

  if (mode === 'crash-before-ack') {
    // Saida abrupta e intencional: PostgreSQL ja confirmou, mas Kafka nao
    // recebeu commit do offset nem disconnect gracioso.
    send(message, () => process.exit(0));
    await new Promise(() => undefined);
  }

  await shutdown();
  send(message, () => process.exit(0));
  await new Promise(() => undefined);
} catch (error) {
  await shutdown();
  send(
    {
      event: 'inbox_consumer_failed',
      mode,
      eventRef,
      readySent,
      resultSent,
      ...safeErrorIdentity(error),
    },
    () => process.exit(1),
  );
  await new Promise(() => undefined);
}

async function shutdown() {
  if (consumer) {
    try {
      await withTimeout(consumer.stop(), 10_000, 'KAFKA_CONSUMER_STOP_TIMEOUT');
      if (consumerRun) {
        await withTimeout(
          consumerRun.catch(() => undefined),
          10_000,
          'KAFKA_CONSUMER_RUN_STOP_TIMEOUT',
        );
      }
      await withTimeout(
        consumer.disconnect(),
        10_000,
        'KAFKA_CONSUMER_DISCONNECT_TIMEOUT',
      );
    } catch {
      // O codigo de falha original permanece; cleanup nunca serializa detalhes.
    }
  }
  consumer = null;
  consumerRun = null;
  if (prisma) {
    try {
      await withTimeout(
        prisma.onModuleDestroy(),
        10_000,
        'PRISMA_DISCONNECT_TIMEOUT',
      );
    } catch {
      // Mesmo contrato fail-safe do cleanup Kafka.
    }
  }
  prisma = null;
}

function parseEnvelope(value) {
  let envelope;
  try {
    envelope = JSON.parse(value?.toString('utf8') ?? '');
  } catch {
    throw new ProofError('KAFKA_ENVELOPE_INVALID_JSON');
  }
  invariant(
    envelope && typeof envelope === 'object' && !Array.isArray(envelope),
    'KAFKA_ENVELOPE_INVALID',
  );
  return envelope;
}

function requiredMode() {
  const value = process.env.INBOX_PROOF_MODE;
  if (value === 'crash-before-ack' || value === 'commit-after-duplicate') {
    return value;
  }
  throw new ProofError('INBOX_PROOF_MODE_INVALID');
}

function requiredDatabaseUrl() {
  const value = process.env.INBOX_PROOF_DATABASE_URL?.trim();
  if (!value) throw new ProofError('DATABASE_URL_REQUIRED');
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new ProofError('DATABASE_URL_INVALID');
  }
  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') {
    throw new ProofError('DATABASE_URL_PROTOCOL_INVALID');
  }
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  const local = LOCAL_DATABASE_HOSTS.has(normalizeHost(url.hostname));
  const namedTestDatabase = /(^|[_-])test($|[_-])/i.test(database);
  const schema = url.searchParams.get('schema') ?? '';
  if (
    (!local && !namedTestDatabase) ||
    !/^mawall_test_outbox_kafka_[a-z0-9]{24}$/.test(schema)
  ) {
    throw new ProofError('UNSAFE_DATABASE_TARGET');
  }
  return url;
}

function requiredSafeKafkaBrokers() {
  const value = process.env.INBOX_PROOF_KAFKA_BROKERS?.trim();
  if (!value) throw new ProofError('KAFKA_BROKERS_REQUIRED');
  const brokers = value
    .split(',')
    .map((item) => item.trim())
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
    if (
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash ||
      !SAFE_KAFKA_HOSTS.has(normalizeHost(parsed.hostname)) ||
      !Number.isInteger(port) ||
      port < 1 ||
      port > 65_535
    ) {
      throw new ProofError('UNSAFE_KAFKA_BROKER');
    }
  }
  return brokers;
}

function requiredPlaintextKafka() {
  const value = process.env.INBOX_PROOF_KAFKA_SSL?.trim().toLowerCase();
  if (value !== 'false') {
    throw new ProofError('KAFKA_SSL_MUST_BE_FALSE_FOR_LOCAL_PROOF');
  }
  return false;
}

function requiredPattern(name, pattern) {
  const value = requiredText(name, 512);
  if (!pattern.test(value)) throw new ProofError(`${name}_INVALID`);
  return value;
}

function requiredText(name, maximumLength) {
  const value = process.env[name];
  if (
    typeof value !== 'string' ||
    value.length < 1 ||
    value.length > maximumLength ||
    value.trim() !== value
  ) {
    throw new ProofError(`${name}_INVALID`);
  }
  return value;
}

function send(message, callback) {
  if (typeof process.send !== 'function') {
    if (callback) callback();
    return;
  }
  process.send(message, callback);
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
  void promise.catch(() => undefined);
  return { promise, resolve, reject };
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

function invariant(condition, code) {
  if (!condition) throw new ProofError(code);
}

function normalizeHost(value) {
  return value.toLowerCase().replace(/^\[|\]$/g, '');
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function safeErrorIdentity(error) {
  const candidate = error && typeof error === 'object' ? error : {};
  const rawCode =
    candidate instanceof ProofError ? candidate.proofCode : candidate.code;
  const errorCode =
    typeof rawCode === 'string'
      ? rawCode.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 96)
      : 'INBOX_CHILD_FAILED';
  const errorType =
    typeof candidate.name === 'string' &&
    /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(candidate.name)
      ? candidate.name
      : 'Error';
  return { errorType, errorCode };
}
