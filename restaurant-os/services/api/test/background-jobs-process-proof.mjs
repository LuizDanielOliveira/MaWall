import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { Queue, QueueEvents } from 'bullmq';
import Redis from 'ioredis';
import { Client } from 'pg';

const API_DIRECTORY = fileURLToPath(new URL('../', import.meta.url));
const MAIN_ENTRYPOINT = fileURLToPath(
  new URL('../dist/main.js', import.meta.url),
);
const WORKER_ENTRYPOINT = fileURLToPath(
  new URL('../dist/worker.js', import.meta.url),
);
const LEGACY_QUEUE_NAME = 'background-v1';
const LANE_QUEUE_NAMES = Object.freeze({
  critical: 'background-critical-v1',
  outbound: 'background-outbound-v1',
  analytics: 'background-analytics-v1',
});
const WORKER_PROFILES = Object.freeze(['critical', 'outbound', 'analytics']);
const LOCAL_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  '[::1]',
  'postgres',
]);
const REDIS_LOCAL_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  '[::1]',
  'redis',
]);
// Production rejects sub-30s public-order scans. Keep the proof on the real
// production cadence and give one full scan plus process startup enough time.
const PHASE_TIMEOUT_MS = 45_000;
const COMMAND_TIMEOUT_MS = 90_000;
const PROCESS_LOG_LIMIT = 64 * 1024;

const runId = randomUUID().replaceAll('-', '');
const disposableDatabase = `mawall_test_jobs_${runId.slice(0, 20)}`;
const databaseSchema = 'public';
const queuePrefix = `mawall-process-proof-${runId.slice(0, 20)}`;
const canaryTenantId = `job01-tenant-${runId}`;
const canaryBranchId = `job01-branch-${runId}`;
const canaryTicketId = `job01-ticket-${runId}`;
const baseDatabaseUrl = requiredUrl('TEST_DATABASE_URL', [
  'postgres:',
  'postgresql:',
]);
const redisUrl = requiredUrl('REDIS_URL', ['redis:', 'rediss:']);
assertSafeDatabase(baseDatabaseUrl);
assertSafeRedis(redisUrl);
assertBuildExists();

const adminDatabaseUrl = new URL(baseDatabaseUrl);
adminDatabaseUrl.searchParams.delete('schema');
adminDatabaseUrl.searchParams.delete('options');
const isolatedDatabaseUrl = new URL(adminDatabaseUrl);
isolatedDatabaseUrl.pathname = `/${disposableDatabase}`;
isolatedDatabaseUrl.searchParams.set('schema', databaseSchema);
const redisConnection = bullMqConnection(redisUrl);

let databaseCreated = false;
let adminClient;
let testClient;
let redisClient;
const queues = new Map();
const queueEvents = new Map();
const workerProcesses = new Map();
let apiProcess;
let proofSucceeded = false;

try {
  adminClient = new Client({ connectionString: adminDatabaseUrl.toString() });
  await withTimeout(
    adminClient.connect(),
    PHASE_TIMEOUT_MS,
    'PostgreSQL connection',
  );
  await withTimeout(
    adminClient.query(`CREATE DATABASE "${disposableDatabase}"`),
    PHASE_TIMEOUT_MS,
    'temporary database creation',
  );
  databaseCreated = true;

  redisClient = new Redis(redisUrl.toString(), {
    connectTimeout: 2_000,
    enableOfflineQueue: false,
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    retryStrategy: () => null,
  });
  await withTimeout(
    redisClient.connect(),
    PHASE_TIMEOUT_MS,
    'Redis connection',
  );
  const pong = await withTimeout(
    redisClient.ping(),
    PHASE_TIMEOUT_MS,
    'Redis PING',
  );
  if (pong !== 'PONG') throw new Error(`Redis PING returned ${String(pong)}`);

  const childEnvironment = processEnvironment(isolatedDatabaseUrl, redisUrl);
  await runPnpm(
    ['exec', 'prisma', 'migrate', 'deploy'],
    childEnvironment,
    COMMAND_TIMEOUT_MS,
  );
  testClient = new Client({ connectionString: isolatedDatabaseUrl.toString() });
  await withTimeout(
    testClient.connect(),
    PHASE_TIMEOUT_MS,
    'temporary database connection',
  );
  await seedExpiredPublicOrderCanary(testClient, databaseSchema, {
    tenantId: canaryTenantId,
    branchId: canaryBranchId,
    ticketId: canaryTicketId,
    runId,
  });
  const readyOverdueCanary = await seedReadyOverdueCanary(
    testClient,
    databaseSchema,
    { tenantId: canaryTenantId, branchId: canaryBranchId, runId },
  );

  for (const [lane, queueName] of Object.entries(LANE_QUEUE_NAMES)) {
    queues.set(
      lane,
      new Queue(queueName, {
        connection: redisConnection,
        prefix: queuePrefix,
      }),
    );
    queueEvents.set(
      lane,
      new QueueEvents(queueName, {
        connection: redisConnection,
        prefix: queuePrefix,
      }),
    );
  }
  await withTimeout(
    Promise.all([
      ...[...queues.values()].map((observedQueue) =>
        observedQueue.waitUntilReady(),
      ),
      ...[...queueEvents.values()].map((events) => events.waitUntilReady()),
    ]),
    PHASE_TIMEOUT_MS,
    'BullMQ lane observers startup',
  );

  const criticalQueue = requiredLaneResource(queues, 'critical');
  const criticalEvents = requiredLaneResource(queueEvents, 'critical');
  const outboundQueue = requiredLaneResource(queues, 'outbound');
  const outboundEvents = requiredLaneResource(queueEvents, 'outbound');
  const analyticsQueue = requiredLaneResource(queues, 'analytics');
  const analyticsEvents = requiredLaneResource(queueEvents, 'analytics');
  const completedJob = waitForCompletedJob(criticalQueue, criticalEvents, {
    name: 'deadline.scan',
  });

  const [criticalPort, outboundPort, analyticsPort, apiPort] =
    await availablePorts(4);
  const workerPorts = new Map([
    ['critical', criticalPort],
    ['outbound', outboundPort],
    ['analytics', analyticsPort],
  ]);
  const workerReadiness = {};
  for (const profile of WORKER_PROFILES) {
    const port = requiredLaneResource(workerPorts, profile);
    const worker = startApplicationProcess(
      `worker-${profile}`,
      WORKER_ENTRYPOINT,
      { ...childEnvironment, PORT: String(port) },
      [`--profile=${profile}`],
    );
    workerProcesses.set(profile, worker);
    await waitForLog(
      worker,
      `"event":"background_worker_ready","queue":"${LANE_QUEUE_NAMES[profile]}"`,
      PHASE_TIMEOUT_MS,
    );
    await waitForLog(
      worker,
      '"event":"realtime_effect_publisher_connected"',
      PHASE_TIMEOUT_MS,
    );
    assertExclusiveWorkerLane(worker, profile);
    workerReadiness[profile] = await waitForWorkerReady(port, worker, profile);
  }

  apiProcess = startApplicationProcess('api', MAIN_ENTRYPOINT, {
    ...childEnvironment,
    // O worker recebe os ciclos para a prova manual; a API agenda somente o
    // deadline, evitando corrida com schedulers analiticos durante o teste.
    PATTERN_MONITOR_ENABLED: 'false',
    OUTCOME_MONITOR_ENABLED: 'false',
    CONSOLIDATION_MONITOR_ENABLED: 'false',
    PORT: String(apiPort),
  });

  await waitForLog(
    apiProcess,
    '"event":"realtime_redis_adapter_enabled"',
    PHASE_TIMEOUT_MS,
  );
  const producerStatus = await waitForProducer(apiPort, apiProcess);
  const expiredTicket = await waitForExpiredPublicOrderCanary(
    testClient,
    databaseSchema,
    canaryTicketId,
  );
  const completed = await withTimeout(
    completedJob,
    PHASE_TIMEOUT_MS,
    'worker consumption of deadline.scan',
  );

  if (completed.name !== 'deadline.scan') {
    throw new Error(`Unexpected completed job ${completed.name}`);
  }
  if (
    completed.data?.schemaVersion !== 2 ||
    completed.data?.source !== 'job-scheduler' ||
    completed.data?.schedulerId !== completed.repeatJobKey
  ) {
    throw new Error(
      'Completed job did not use the versioned scheduler envelope',
    );
  }
  if (
    typeof completed.repeatJobKey !== 'string' ||
    completed.repeatJobKey.length === 0 ||
    typeof completed.id !== 'string'
  ) {
    throw new Error(
      'BullMQ JobScheduler did not preserve its top-level identity and canonical job ID',
    );
  }
  const logicalSlotPrefix = `repeat:${completed.repeatJobKey}:`;
  const rawLogicalSlot = completed.id.startsWith(logicalSlotPrefix)
    ? completed.id.slice(logicalSlotPrefix.length)
    : '';
  const logicalSlot = Number(rawLogicalSlot);
  if (
    !/^[1-9][0-9]{0,15}$/.test(rawLogicalSlot) ||
    !Number.isSafeInteger(logicalSlot) ||
    logicalSlot <= 0 ||
    String(logicalSlot) !== rawLogicalSlot ||
    (completed.prevMillis !== undefined && completed.prevMillis !== logicalSlot)
  ) {
    throw new Error(
      'BullMQ JobScheduler did not preserve a canonical logical slot',
    );
  }
  if (completed.returnvalue?.executed !== true) {
    throw new Error(
      `Worker completed without executing the job: ${JSON.stringify(completed.returnvalue)}`,
    );
  }
  if (
    typeof completed.returnvalue.detail?.scanned !== 'number' ||
    typeof completed.returnvalue.detail?.breached !== 'number'
  ) {
    throw new Error(
      `Worker result is missing deadline counters: ${JSON.stringify(completed.returnvalue)}`,
    );
  }

  // REL-00: em producao AI_MODE resolve para 'off' (parede hard-off de
  // release-capabilities, AI_01_AI_02_NOT_CERTIFIED) mesmo com os monitores
  // PATTERN/OUTCOME/CONSOLIDATION habilitados no env. O contrato real do
  // perfil beta tem DUAS metades: a lane analytics CONSOME o ciclo (provado
  // pela conclusao do job) e a parede SEGURA (provado pelo motivo).
  const manualSlotBase = Date.now() + 60_000;
  const pattern = await enqueueManualCycle(
    analyticsQueue,
    analyticsEvents,
    'sinapse.pattern.refresh',
    new Date(manualSlotBase).toISOString(),
  );
  const outcome = await enqueueManualCycle(
    analyticsQueue,
    analyticsEvents,
    'sinapse.outcome.evaluate',
    new Date(manualSlotBase + 1_000).toISOString(),
  );
  const consolidation = await enqueueManualCycle(
    analyticsQueue,
    analyticsEvents,
    'sinapse.consolidation.run',
    new Date(manualSlotBase + 2_000).toISOString(),
  );
  assertDisabledByProductionWall(pattern);
  assertDisabledByProductionWall(outcome);
  assertDisabledByProductionWall(consolidation);

  // A recuperacao de lease fantasma precisa de um job que EXECUTA no perfil
  // beta: o gate 'disabled' vem ANTES da lease no processor, entao um job
  // desligado jamais reporta lease-held. public-order.expire esta habilitado
  // (PUBLIC_ORDER_EXPIRY_ENABLED), roda na lane critical e nao e watermarked
  // — exatamente o coalescimento que producao pratica: o ciclo bloqueado
  // conclui como lease-held e quem executa e a varredura seguinte, depois que
  // o TTL da lease do dono morto vence.
  await seedPhantomLease(
    testClient,
    databaseSchema,
    'public-order.expire',
    3_000,
  );
  const phantomRecovery = await enqueueRecoveredManualCycle(
    testClient,
    criticalQueue,
    criticalEvents,
    'public-order.expire',
    new Date(manualSlotBase + 3_000).toISOString(),
  );
  assertExecutedCounters(phantomRecovery, ['branches', 'expired', 'failed']);

  // O VIGIA DO PRONTO VENCIDO (pronto pelo tempo, 15/11/2026). O job roda no
  // worker critico de verdade, dentro do escopo de sistema do processor: um
  // nome fora de `BACKGROUND_SYSTEM_SCOPE_SUBJECTS` lancaria
  // SYSTEM_SCOPE_SUBJECT_NOT_ALLOWLISTED e o ciclo cairia na DLQ (attempts 1).
  // A canaria e um pedido com o prazo vencido ha 10 min: o vigia abre UM
  // aviso e nao toca no status do pedido nem da comanda.
  const readyOverdue = await runReadyOverdueCycle(
    criticalQueue,
    criticalEvents,
    manualSlotBase + 10_000,
  );
  assertExecutedCounters(readyOverdue, [
    'elected',
    'openAlerts',
    'raised',
    'updated',
    'unchanged',
    'resolved',
    'skippedLocked',
    'failedBranches',
  ]);
  const readyOverdueState = await assertReadyOverdueCanary(
    testClient,
    databaseSchema,
    readyOverdueCanary,
  );

  const outbound = await enqueueManualCycle(
    outboundQueue,
    outboundEvents,
    'integration.sync',
    new Date(manualSlotBase + 4_000).toISOString(),
  );
  if (
    outbound.returnvalue?.executed !== false ||
    outbound.returnvalue?.reason !== 'disabled'
  ) {
    throw new Error(
      `Outbound lane did not consume the intentionally disabled integration cycle: ${JSON.stringify(outbound.returnvalue)}`,
    );
  }

  // A parede tambem nao pode deixar rastro duravel: um ciclo 'disabled'
  // retorna antes do claim/complete da watermark, entao NENHUMA linha pode
  // existir para os tres schedulers Sinapse. Se aparecer uma, algum efeito
  // rodou por tras da parede.
  const watermarks = await assertAbsentWatermarks(testClient, databaseSchema, [
    'sinapse.pattern.refresh',
    'sinapse.outcome.evaluate',
    'sinapse.consolidation.run',
  ]);

  proofSucceeded = true;
  console.log(
    JSON.stringify({
      event: 'background_jobs_process_proof_passed',
      apiPid: apiProcess.child.pid,
      workerPids: Object.fromEntries(
        [...workerProcesses].map(([profile, processState]) => [
          profile,
          processState.child.pid,
        ]),
      ),
      workerReadiness,
      producerState: producerStatus.producer.state,
      producerTopology: producerStatus.topology,
      producerQueues: producerStatus.producer.queues,
      realtime: {
        apiAdapter: 'up',
        workerEmitters: [...WORKER_PROFILES],
      },
      completedJob: completed.name,
      completedLane: 'critical',
      logicalSlot,
      scanned: completed.returnvalue.detail.scanned,
      breached: completed.returnvalue.detail.breached,
      sinapse: {
        wall: 'AI_01_AI_02_NOT_CERTIFIED',
        pattern: pattern.returnvalue,
        outcome: outcome.returnvalue,
        consolidation: consolidation.returnvalue,
        completedWatermarks: watermarks,
      },
      phantomLease: {
        lane: 'critical',
        job: phantomRecovery.name,
        attemptsStarted: phantomRecovery.attemptsStarted,
        detail: phantomRecovery.returnvalue.detail,
      },
      readyOverdue: {
        lane: 'critical',
        job: readyOverdue.name,
        detail: readyOverdue.returnvalue.detail,
        canary: readyOverdueState,
      },
      outbound: {
        lane: 'outbound',
        job: outbound.name,
        result: outbound.returnvalue,
      },
      functionalCanary: {
        publicOrderTicketId: canaryTicketId,
        publicOrderTicketStatus: expiredTicket.status,
        publicOrderReviewedAt: expiredTicket.reviewedAt,
      },
    }),
  );
} catch (error) {
  console.error(
    `[background-jobs-proof] ${error instanceof Error ? error.message : String(error)}`,
  );
  printProcessTail(apiProcess);
  for (const worker of workerProcesses.values()) printProcessTail(worker);
  process.exitCode = 1;
} finally {
  await terminateProcess(apiProcess);
  await Promise.allSettled(
    [...workerProcesses.values()].map((worker) => terminateProcess(worker)),
  );

  try {
    const closeResults = await withTimeout(
      Promise.allSettled([
        ...[...queueEvents.values()].map((events) => events.close()),
        ...[...queues.values()].map((observedQueue) => observedQueue.close()),
      ]),
      5_000,
      'BullMQ lane observers cleanup',
    );
    const closeFailure = closeResults.find(
      (result) => result.status === 'rejected',
    );
    if (closeFailure?.status === 'rejected') throw closeFailure.reason;
  } catch (error) {
    proofSucceeded = false;
    process.exitCode = 1;
    console.error(
      `[background-jobs-proof] BullMQ cleanup failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    await Promise.allSettled([
      ...[...queueEvents.values()].map((events) => events.disconnect()),
      ...[...queues.values()].map((observedQueue) =>
        observedQueue.disconnect(),
      ),
    ]);
  }

  if (redisClient) {
    try {
      await withTimeout(
        deleteNamespacedRedisKeys(redisClient, queuePrefix),
        PHASE_TIMEOUT_MS,
        'namespaced Redis cleanup',
      );
    } catch (error) {
      proofSucceeded = false;
      process.exitCode = 1;
      console.error(
        `[background-jobs-proof] Redis cleanup failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      redisClient.disconnect();
    }
  }

  if (testClient) {
    try {
      await withTimeout(
        testClient.end(),
        5_000,
        'temporary database client cleanup',
      );
    } catch (error) {
      proofSucceeded = false;
      process.exitCode = 1;
      console.error(
        `[background-jobs-proof] Temporary database client cleanup failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  if (databaseCreated && adminClient) {
    try {
      if (!/^mawall_test_jobs_[a-f0-9]{20}$/.test(disposableDatabase)) {
        throw new Error('Unsafe temporary database name');
      }
      await withTimeout(
        adminClient.query(
          `DROP DATABASE IF EXISTS "${disposableDatabase}" WITH (FORCE)`,
        ),
        PHASE_TIMEOUT_MS,
        'temporary database cleanup',
      );
    } catch (error) {
      proofSucceeded = false;
      process.exitCode = 1;
      console.error(
        `[background-jobs-proof] Database cleanup failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  if (adminClient) {
    await withTimeout(
      adminClient.end(),
      5_000,
      'PostgreSQL client cleanup',
    ).catch((error) => {
      proofSucceeded = false;
      process.exitCode = 1;
      console.error(
        `[background-jobs-proof] PostgreSQL client cleanup failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    });
  }

  if (!proofSucceeded) process.exitCode = 1;
}

function requiredUrl(name, allowedProtocols) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} is not a valid URL`);
  }
  if (!allowedProtocols.includes(url.protocol)) {
    throw new Error(`${name} must use ${allowedProtocols.join(' or ')}`);
  }
  return url;
}

function assertSafeDatabase(url) {
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!database) throw new Error('TEST_DATABASE_URL must name a database');
  const local = LOCAL_HOSTS.has(url.hostname.toLowerCase());
  const namedTestDatabase = /(^|[_-])test($|[_-])/i.test(database);
  if (!local && !namedTestDatabase) {
    throw new Error(
      'Remote TEST_DATABASE_URL must point to a database whose name contains test',
    );
  }
}

function assertSafeRedis(url) {
  if (!REDIS_LOCAL_HOSTS.has(url.hostname.toLowerCase())) {
    throw new Error(
      'REDIS_URL must point to localhost or the CI redis service for this destructive proof',
    );
  }
  if (!/^mawall-process-proof-[a-f0-9]{20}$/.test(queuePrefix)) {
    throw new Error('Unsafe Redis queue prefix');
  }
}

function assertBuildExists() {
  for (const entrypoint of [MAIN_ENTRYPOINT, WORKER_ENTRYPOINT]) {
    if (!existsSync(entrypoint)) {
      throw new Error(
        `Missing ${entrypoint}. Run pnpm --filter api build before the process proof.`,
      );
    }
  }
}

async function seedExpiredPublicOrderCanary(
  client,
  databaseSchema,
  { tenantId, branchId, ticketId, runId: seedRunId },
) {
  await client.query(
    `INSERT INTO "${databaseSchema}"."Tenant"
      ("id", "name", "slug", "updatedAt")
     VALUES ($1, 'JOB-01 canary', $2, CURRENT_TIMESTAMP)`,
    [tenantId, `job01-${seedRunId}`],
  );
  await client.query(
    `INSERT INTO "${databaseSchema}"."Branch"
      ("id", "tenantId", "name", "slug", "updatedAt")
     VALUES ($1, $2, 'JOB-01 canary', 'job01', CURRENT_TIMESTAMP)`,
    [branchId, tenantId],
  );
  await client.query(
    `INSERT INTO "${databaseSchema}"."PublicOrderTicket" (
      "id", "tenantId", "branchId", "clientRequestId",
      "trackingTokenHash", "status", "channel", "customerName",
      "customerPhone", "paymentIntent", "itemsSnapshot", "subtotalCents",
      "totalCents", "menuEtag", "expiresAt", "sourceIpHash", "updatedAt"
    ) VALUES (
      $1, $2, $3, $4, $5, 'PENDING_REVIEW', 'TAKEAWAY', 'Canary JOB-01',
      '5511999999999', 'CASH_ON_DELIVERY', '[]'::jsonb, 100, 100,
      'job01-etag', CURRENT_TIMESTAMP - INTERVAL '1 minute', $6,
      CURRENT_TIMESTAMP
    )`,
    [
      ticketId,
      tenantId,
      branchId,
      `job01-request-${seedRunId}`,
      seedRunId.repeat(2),
      seedRunId.repeat(2),
    ],
  );
}

/**
 * A CANARIA DO VIGIA DO PRONTO VENCIDO: uma praca de cozinha, um pedido de
 * retirada em preparo e uma comanda viva com o relogio congelado, o prazo da
 * loja vencido ha 10 min. Os instantes sao gravados em UTC sem fuso, como o
 * Prisma grava `DateTime` (`timestamp(3)`), para nao depender do fuso da
 * sessao do Postgres.
 */
async function seedReadyOverdueCanary(
  client,
  databaseSchema,
  { tenantId, branchId, runId: seedRunId },
) {
  const stationId = `job01-station-${seedRunId}`;
  const orderId = `job01-order-${seedRunId}`;
  const kitchenTicketId = `job01-kitchen-ticket-${seedRunId}`;
  await client.query(
    `INSERT INTO "${databaseSchema}"."KitchenStation"
      ("id", "tenantId", "branchId", "name", "type", "updatedAt")
     VALUES ($1, $2, $3, 'JOB-01 cozinha', 'KITCHEN', CURRENT_TIMESTAMP)`,
    [stationId, tenantId, branchId],
  );
  await client.query(
    `INSERT INTO "${databaseSchema}"."Order" (
      "id", "tenantId", "branchId", "channel", "status", "code",
      "customerName", "createdBy", "sentAt", "createdAt", "updatedAt"
    ) VALUES (
      $1, $2, $3, 'TAKEAWAY', 'IN_PREPARATION', 'JOB01',
      'Canary JOB-01', 'job01-canary',
      (now() AT TIME ZONE 'UTC') - INTERVAL '70 minutes',
      (now() AT TIME ZONE 'UTC') - INTERVAL '70 minutes',
      (now() AT TIME ZONE 'UTC') - INTERVAL '70 minutes'
    )`,
    [orderId, tenantId, branchId],
  );
  await client.query(
    `INSERT INTO "${databaseSchema}"."KitchenTicket" (
      "id", "tenantId", "branchId", "orderId", "kitchenStationId", "status",
      "startedAt", "readyDueAt", "readyDeadlineAt", "createdAt", "updatedAt"
    ) VALUES (
      $1, $2, $3, $4, $5, 'IN_PREPARATION',
      (now() AT TIME ZONE 'UTC') - INTERVAL '70 minutes',
      (now() AT TIME ZONE 'UTC') - INTERVAL '30 minutes',
      (now() AT TIME ZONE 'UTC') - INTERVAL '10 minutes',
      (now() AT TIME ZONE 'UTC') - INTERVAL '70 minutes',
      (now() AT TIME ZONE 'UTC') - INTERVAL '70 minutes'
    )`,
    [kitchenTicketId, tenantId, branchId, orderId, stationId],
  );
  const before = await readReadyOverdueCanaryRows(client, databaseSchema, {
    orderId,
    kitchenTicketId,
  });
  return { orderId, kitchenTicketId, before };
}

async function readReadyOverdueCanaryRows(
  client,
  databaseSchema,
  { orderId, kitchenTicketId },
) {
  const order = await client.query(
    `SELECT "status", "updatedAt" FROM "${databaseSchema}"."Order" WHERE "id" = $1`,
    [orderId],
  );
  const ticket = await client.query(
    `SELECT "status", "readyAt", "readyHow", "updatedAt"
       FROM "${databaseSchema}"."KitchenTicket" WHERE "id" = $1`,
    [kitchenTicketId],
  );
  const orderRow = order.rows[0];
  const ticketRow = ticket.rows[0];
  if (!orderRow || !ticketRow) {
    throw new Error('Ready overdue canary rows are missing');
  }
  return {
    orderStatus: String(orderRow.status),
    orderUpdatedAt: new Date(orderRow.updatedAt).toISOString(),
    ticketStatus: String(ticketRow.status),
    ticketReadyAt: ticketRow.readyAt
      ? new Date(ticketRow.readyAt).toISOString()
      : null,
    ticketReadyHow: ticketRow.readyHow ?? null,
    ticketUpdatedAt: new Date(ticketRow.updatedAt).toISOString(),
  };
}

/**
 * Exatamente UM aviso aberto para a canaria, e o pedido e a comanda como
 * nasceram: o vigia so avisa, nunca escreve status.
 */
async function assertReadyOverdueCanary(client, databaseSchema, canary) {
  const alerts = await client.query(
    `SELECT "status", "severity", "entity"
       FROM "${databaseSchema}"."OperationalAlert"
      WHERE "type" = 'ORDER_READY_OVERDUE' AND "entityId" = $1`,
    [canary.orderId],
  );
  if (alerts.rows.length !== 1 || alerts.rows[0].status !== 'OPEN') {
    throw new Error(
      `Ready overdue canary expected one OPEN alert, got ${JSON.stringify(alerts.rows)}`,
    );
  }
  const after = await readReadyOverdueCanaryRows(client, databaseSchema, {
    orderId: canary.orderId,
    kitchenTicketId: canary.kitchenTicketId,
  });
  if (JSON.stringify(after) !== JSON.stringify(canary.before)) {
    throw new Error(
      `Ready overdue watch wrote production state: ${JSON.stringify({
        before: canary.before,
        after,
      })}`,
    );
  }
  return {
    alertStatus: String(alerts.rows[0].status),
    alertSeverity: String(alerts.rows[0].severity),
    alertEntity: String(alerts.rows[0].entity),
    orderStatus: after.orderStatus,
    ticketStatus: after.ticketStatus,
  };
}

/**
 * Um ciclo manual do vigia na lane critica, ate ele EXECUTAR. O agendador da
 * API tambem roda o vigia a cada 30 s, e o ciclo que encontra a lease na mao
 * dele conclui como `lease-held`: tenta de novo. Qualquer outro desfecho, ou
 * uma falha (que com `attempts: 1` e DLQ), reprova na hora.
 */
async function runReadyOverdueCycle(observedQueue, events, scheduledAtBase) {
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const jobId = `process-proof-kitchen-ready-overdue-${attempt}-${runId.slice(0, 12)}`;
    const settled = waitForSettledJob(observedQueue, events, jobId);
    await observedQueue.add(
      'kitchen.ready-overdue.scan',
      {
        schemaVersion: 2,
        source: 'manual-redrive',
        scheduledAt: new Date(scheduledAtBase + attempt * 1_000).toISOString(),
      },
      {
        jobId,
        attempts: 1,
        removeOnComplete: false,
        removeOnFail: false,
      },
    );
    const completed = await withTimeout(
      settled,
      PHASE_TIMEOUT_MS,
      'worker consumption of kitchen.ready-overdue.scan',
    );
    if (completed.returnvalue?.executed === true) return completed;
    if (completed.returnvalue?.reason !== 'lease-held') {
      throw new Error(
        `kitchen.ready-overdue.scan did not execute: ${JSON.stringify(completed.returnvalue)}`,
      );
    }
    await delay(500);
  }
  throw new Error(
    'kitchen.ready-overdue.scan stayed lease-held across five manual cycles',
  );
}

/** Concluido resolve; FALHOU (o caminho da DLQ) rejeita com o motivo. */
function waitForSettledJob(observedQueue, events, jobId) {
  return new Promise((resolve, reject) => {
    const onCompleted = async ({ jobId: completedId }) => {
      if (completedId !== jobId) return;
      try {
        const job = await observedQueue.getJob(jobId);
        if (!job) {
          throw new Error(`Completed BullMQ job ${jobId} was not retained`);
        }
        cleanup();
        resolve({
          name: job.name,
          id: job.id,
          data: job.data,
          returnvalue: job.returnvalue,
          attemptsStarted: job.attemptsStarted,
        });
      } catch (error) {
        cleanup();
        reject(error);
      }
    };
    const onFailed = ({ jobId: failedId, failedReason }) => {
      if (failedId !== jobId) return;
      cleanup();
      reject(
        new Error(
          `${jobId} failed (dead letter path): ${String(failedReason ?? '').slice(0, 200)}`,
        ),
      );
    };
    const onError = (error) => {
      cleanup();
      reject(error);
    };
    const cleanup = () => {
      events.off('completed', onCompleted);
      events.off('failed', onFailed);
      events.off('error', onError);
    };
    events.on('completed', onCompleted);
    events.on('failed', onFailed);
    events.on('error', onError);
  });
}

async function waitForExpiredPublicOrderCanary(
  client,
  databaseSchema,
  ticketId,
) {
  return withTimeout(
    (async () => {
      for (;;) {
        const result = await client.query(
          `SELECT "status", "reviewedAt"
             FROM "${databaseSchema}"."PublicOrderTicket"
            WHERE "id" = $1`,
          [ticketId],
        );
        const ticket = result.rows[0];
        if (ticket?.status === 'EXPIRED' && ticket.reviewedAt) {
          return {
            status: ticket.status,
            reviewedAt: new Date(ticket.reviewedAt).toISOString(),
          };
        }
        await delay(100);
      }
    })(),
    PHASE_TIMEOUT_MS,
    'public-order expiration functional canary',
  );
}

function processEnvironment(databaseUrl, redis) {
  const environment = {
    ...process.env,
    NODE_ENV: 'production',
    LISTEN_HOST: '127.0.0.1',
    TENANT_GUARD_MODE: 'enforce',
    DATABASE_URL: databaseUrl.toString(),
    DATABASE_POOL_SIZE: '8',
    REDIS_URL: redis.toString(),
    // ConfigModule also loads services/api/.env. Explicit matching legacy
    // coordinates keep that file from reintroducing a different endpoint into
    // this isolated proof while exercising the URL + host/port parity path.
    REDIS_HOST: redis.hostname,
    REDIS_PORT: redis.port || '6379',
    BACKGROUND_JOBS_MODE: 'queue',
    BACKGROUND_JOBS_ROLE: 'api',
    FLEET_PROCESS_ROLE: 'api',
    BACKGROUND_JOBS_TOPOLOGY: 'lanes',
    BACKGROUND_JOBS_WORKER_LANES: '',
    BACKGROUND_JOBS_DRAIN_LEGACY: 'false',
    BACKGROUND_JOBS_QUEUE_PREFIX: queuePrefix,
    BACKGROUND_JOBS_ATTEMPTS: '1',
    BACKGROUND_JOBS_BACKOFF_MS: '100',
    BACKGROUND_JOBS_LOCK_DURATION_MS: '30000',
    BACKGROUND_JOBS_LEASE_TIMEOUT_MS: '30000',
    BACKGROUND_JOBS_HEARTBEAT_INTERVAL_MS: '1000',
    BACKGROUND_JOBS_HEARTBEAT_TTL_MS: '5000',
    BACKGROUND_JOBS_OBSERVABILITY_INTERVAL_MS: '1000',
    BACKGROUND_JOBS_SNAPSHOT_MAX_AGE_MS: '5000',
    BACKGROUND_JOBS_REDRIVE_ENABLED: 'false',
    BACKGROUND_JOBS_DISCARD_ENABLED: 'false',
    PROJECTIONS_SCHEDULER_ENABLED: 'false',
    DEADLINE_MONITOR_ENABLED: 'true',
    DEADLINE_MONITOR_INTERVAL_MS: '500',
    PUBLIC_ORDER_EXPIRY_ENABLED: 'true',
    PUBLIC_ORDER_EXPIRY_INTERVAL_MS: '30000',
    // O vigia do pronto vencido roda no perfil de producao (cadencia real de
    // 30 s); a prova enfileira um ciclo manual e exige que ele execute.
    READY_OVERDUE_SCAN_ENABLED: 'true',
    READY_OVERDUE_SCAN_INTERVAL_MS: '30000',
    REALTIME_REDIS_ADAPTER_ENABLED: 'true',
    REALTIME_REDIS_EMITTER_ENABLED: 'true',
    OUTBOX_RELAY_ENABLED: 'false',
    WEBHOOKS_ENABLED: 'false',
    INTEGRATION_SYNC_ENABLED: 'false',
    ALERTS_ENGINE_ENABLED: 'false',
    LOAD_MONITOR_ENABLED: 'false',
    PATTERN_MONITOR_ENABLED: 'true',
    OUTCOME_MONITOR_ENABLED: 'true',
    CONSOLIDATION_MONITOR_ENABLED: 'true',
    INITIATIVE_MONITOR_ENABLED: 'false',
    INITIATIVE_ROLLOUT_ENABLED: 'false',
    KAFKA_ENABLED: 'false',
    // Esta prova afirma a METADE hard-off do contrato de IA (jobs da Sinapse
    // barrados pela parede) e precisa ser hermetica nesse eixo: o .env do
    // desenvolvedor pode espelhar o perfil read-only de producao (14/08/2026,
    // paredes DL-01 + IA leitura abertas) e o ConfigModule o carrega por
    // baixo. O read-only deterministico tem certificacao propria em
    // assistant-chat.deterministic.spec.ts; aqui o pino garante que a parede
    // off segue provada independente do ambiente da maquina.
    AI_MODE: 'off',
    AUTOPILOT_ENABLED: 'false',
    OTEL_ENABLED: 'false',
    HTTP_ACCESS_LOG_ENABLED: 'false',
    METRICS_ENABLED: 'false',
    JWT_ACCESS_SECRET: 'process-proof-access-secret-32-characters',
    JWT_REFRESH_SECRET: 'process-proof-refresh-secret-32-characters',
    MFA_ENCRYPTION_KEY: 'ab'.repeat(32),
    // PUB-01: em producao o keyring do token publico falha fechado sem o
    // segredo; a prova roda moldada como producao e declara um hex proprio
    // de 64 chars (forma exigida pelo schema), distinto das demais chaves.
    PUBLIC_STORE_TOKEN_SECRET: 'cd'.repeat(32),
    // SEC-01: producao exige allowlist IP/CIDR explicita para confiar em
    // X-Forwarded-For; a prova fala direto com 127.0.0.1, sem proxy.
    TRUST_PROXY: '127.0.0.1/32',
    CORS_ORIGIN: 'http://127.0.0.1:5173',
    FRONTEND_URL: 'http://127.0.0.1:5173',
    ANTHROPIC_API_KEY: '',
    MAPBOX_TOKEN: '',
    SUPER_ADMIN_EMAILS: '',
  };
  return environment;
}

function bullMqConnection(url) {
  const database = url.pathname.replace(/^\//, '');
  return {
    host: url.hostname,
    port: url.port ? Number(url.port) : 6379,
    maxRetriesPerRequest: null,
    ...(url.username ? { username: decodeURIComponent(url.username) } : {}),
    ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
    ...(database ? { db: Number(database) } : {}),
    ...(url.protocol === 'rediss:' ? { tls: {} } : {}),
  };
}

async function runPnpm(args, environment, timeoutMs) {
  const packageManagerEntrypoint = process.env.npm_execpath;
  if (!packageManagerEntrypoint) {
    throw new Error(
      'Start the proof through pnpm so npm_execpath is available',
    );
  }
  const javascriptEntrypoint = /\.(?:c?js|mjs)$/i.test(
    packageManagerEntrypoint,
  );
  const command = javascriptEntrypoint
    ? process.execPath
    : packageManagerEntrypoint;
  const commandArgs = javascriptEntrypoint
    ? [packageManagerEntrypoint, ...args]
    : args;
  const state = captureProcess(
    'migration',
    spawn(command, commandArgs, {
      cwd: API_DIRECTORY,
      env: environment,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    }),
  );

  try {
    await withTimeout(
      waitForExit(state, true),
      timeoutMs,
      `pnpm ${args.join(' ')}`,
    );
  } catch (error) {
    await terminateProcess(state);
    throw error;
  }
}

function startApplicationProcess(
  label,
  entrypoint,
  environment,
  arguments_ = [],
) {
  return captureProcess(
    label,
    spawn(process.execPath, [entrypoint, ...arguments_], {
      cwd: API_DIRECTORY,
      env: environment,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    }),
  );
}

function captureProcess(label, child) {
  const state = { label, child, stdout: '', stderr: '' };
  child.stdout?.on('data', (chunk) => {
    state.stdout = appendLog(state.stdout, chunk);
  });
  child.stderr?.on('data', (chunk) => {
    state.stderr = appendLog(state.stderr, chunk);
  });
  return state;
}

function appendLog(current, chunk) {
  const next = current + chunk.toString('utf8');
  return next.length > PROCESS_LOG_LIMIT
    ? next.slice(next.length - PROCESS_LOG_LIMIT)
    : next;
}

async function waitForLog(state, expected, timeoutMs) {
  await withTimeout(
    (async () => {
      while (
        !state.stdout.includes(expected) &&
        !state.stderr.includes(expected)
      ) {
        assertProcessRunning(state);
        await delay(50);
      }
    })(),
    timeoutMs,
    `${state.label} log ${expected}`,
  );
}

async function waitForProducer(port, state) {
  let lastStatus = 'unreachable';
  return withTimeout(
    (async () => {
      for (;;) {
        assertProcessRunning(state);
        try {
          const response = await fetch(
            `http://127.0.0.1:${port}/api/health/background-jobs`,
            { signal: AbortSignal.timeout(1_000) },
          );
          if (response.ok) {
            const status = await response.json();
            lastStatus = JSON.stringify(status);
            if (
              status.mode !== 'queue' ||
              status.role !== 'api' ||
              status.topology !== 'lanes' ||
              status.producer?.enabled !== true ||
              status.worker?.enabled !== false ||
              !hasExactMembers(status.producer?.queues, [
                LEGACY_QUEUE_NAME,
                ...Object.values(LANE_QUEUE_NAMES),
              ])
            ) {
              throw new Error(
                `API process has an unsafe runtime: ${lastStatus}`,
              );
            }
            if (status.producer.state === 'up') return status;
          }
        } catch (error) {
          if (
            error instanceof Error &&
            error.message.startsWith('API process has an unsafe runtime')
          ) {
            throw error;
          }
        }
        await delay(100);
      }
    })(),
    PHASE_TIMEOUT_MS,
    () => `API producer readiness (last status: ${lastStatus})`,
  );
}

async function waitForWorkerReady(port, state, profile) {
  let lastStatus = 'unreachable';
  return withTimeout(
    (async () => {
      for (;;) {
        assertProcessRunning(state);
        try {
          const response = await fetch(
            `http://127.0.0.1:${port}/health/ready`,
            { signal: AbortSignal.timeout(1_000) },
          );
          const status = await response.json();
          lastStatus = JSON.stringify(status);
          if (
            response.ok &&
            status.status === 'ready' &&
            status.component === `worker-${profile}` &&
            status.role === profile
          ) {
            return {
              port,
              status: status.status,
              component: status.component,
              role: status.role,
              queue: LANE_QUEUE_NAMES[profile],
            };
          }
        } catch {
          // O processo e a resposta sao reavaliados ate o limite da fase.
        }
        await delay(100);
      }
    })(),
    PHASE_TIMEOUT_MS,
    () => `${profile} worker readiness (last status: ${lastStatus})`,
  );
}

function waitForCompletedJob(observedQueue, events, expectation = {}) {
  return new Promise((resolve, reject) => {
    const onCompleted = async ({ jobId }) => {
      if (expectation.jobId && expectation.jobId !== jobId) return;
      try {
        const job = await observedQueue.getJob(jobId);
        if (!job)
          throw new Error(`Completed BullMQ job ${jobId} was not retained`);
        if (expectation.name && expectation.name !== job.name) return;
        cleanup();
        resolve({
          name: job.name,
          id: job.id,
          data: job.data,
          returnvalue: job.returnvalue,
          repeatJobKey: job.repeatJobKey,
          prevMillis: job.opts?.prevMillis,
          attemptsStarted: job.attemptsStarted,
        });
      } catch (error) {
        cleanup();
        reject(error);
      }
    };
    const onError = (error) => {
      cleanup();
      reject(error);
    };
    const cleanup = () => {
      events.off('completed', onCompleted);
      events.off('error', onError);
    };
    events.on('completed', onCompleted);
    events.on('error', onError);
  });
}

function requiredLaneResource(resources, lane) {
  const resource = resources.get(lane);
  if (!resource) throw new Error(`Missing process-proof resource for ${lane}`);
  return resource;
}

function hasExactMembers(value, expected) {
  return (
    Array.isArray(value) &&
    value.length === expected.length &&
    expected.every((item) => value.includes(item))
  );
}

function assertExclusiveWorkerLane(state, profile) {
  const ownedQueues = [
    ...state.stdout.matchAll(
      /"event":"background_worker_ready","queue":"([^"]+)"/g,
    ),
  ].map((match) => match[1]);
  const expected = LANE_QUEUE_NAMES[profile];
  if (!hasExactMembers(ownedQueues, [expected])) {
    throw new Error(
      `${profile} worker owns unexpected queues: ${JSON.stringify(ownedQueues)}`,
    );
  }
}

async function enqueueRecoveredManualCycle(
  client,
  observedQueue,
  events,
  name,
  scheduledAt,
) {
  const jobId = `process-proof-recovery-${name.replaceAll('.', '-')}-${runId.slice(0, 12)}`;
  const firstCompletion = waitForCompletedJob(observedQueue, events, {
    jobId,
  });
  await observedQueue.add(
    name,
    {
      schemaVersion: 2,
      source: 'manual-redrive',
      scheduledAt,
    },
    {
      jobId,
      attempts: 1,
      removeOnComplete: false,
      removeOnFail: false,
    },
  );
  const coalesced = await withTimeout(
    firstCompletion,
    PHASE_TIMEOUT_MS,
    `initial lease contention for ${name}`,
  );
  if (
    coalesced.returnvalue?.executed !== false ||
    coalesced.returnvalue?.reason !== 'lease-held'
  ) {
    throw new Error(
      `${name} did not expose the simulated phantom lease: ${JSON.stringify(coalesced.returnvalue)}`,
    );
  }

  // Job nao-watermarked nunca espera lease (waitForAvailability e exclusivo
  // da retomada watermarked): em producao o ciclo bloqueado coalesce e quem
  // executa e a varredura SEGUINTE, depois que o TTL do dono morto vence. O
  // retry manual abaixo faz o papel dessa proxima varredura — por isso espera
  // primeiro a lease fantasma expirar de verdade no banco.
  await waitForPhantomLeaseExpiry(client, databaseSchema, name);

  let recovered;
  for (let attempt = 1; ; attempt += 1) {
    const recoveredCompletion = waitForCompletedJob(observedQueue, events, {
      jobId,
    });
    const retained = await observedQueue.getJob(jobId);
    if (!retained) throw new Error(`Missing completed recovery job ${jobId}`);
    await retained.retry('completed');
    recovered = await withTimeout(
      recoveredCompletion,
      PHASE_TIMEOUT_MS,
      `stalled-style recovery of ${name}`,
    );
    if (recovered.returnvalue?.executed === true) break;
    // A varredura AGENDADA do mesmo job pode estar segurando a lease real por
    // alguns milissegundos; somente esse motivo justifica tentar de novo.
    if (recovered.returnvalue?.reason !== 'lease-held' || attempt >= 5) {
      throw new Error(
        `${name} did not recover after the phantom lease expired: ${JSON.stringify(recovered.returnvalue)}`,
      );
    }
    await delay(250);
  }
  if (recovered.attemptsStarted < 2) {
    throw new Error(
      `${name} recovery did not re-enter active: ${String(recovered.attemptsStarted)}`,
    );
  }
  return { ...recovered, scheduledAt };
}

async function waitForPhantomLeaseExpiry(client, databaseSchema, name) {
  await withTimeout(
    (async () => {
      for (;;) {
        const result = await client.query(
          `SELECT 1
             FROM "${databaseSchema}"."BackgroundJobLease"
            WHERE "name" = $1 AND "leaseExpiresAt" <= CURRENT_TIMESTAMP`,
          [name],
        );
        if (result.rowCount === 1) return;
        await delay(100);
      }
    })(),
    PHASE_TIMEOUT_MS,
    `phantom lease expiry for ${name}`,
  );
}

async function enqueueManualCycle(observedQueue, events, name, scheduledAt) {
  const jobId = `process-proof-${name.replaceAll('.', '-')}-${runId.slice(0, 12)}`;
  const completedJob = waitForCompletedJob(observedQueue, events, { jobId });
  await observedQueue.add(
    name,
    {
      schemaVersion: 2,
      source: 'manual-redrive',
      scheduledAt,
    },
    {
      jobId,
      attempts: 1,
      removeOnComplete: false,
      removeOnFail: false,
    },
  );
  const completed = await withTimeout(
    completedJob,
    PHASE_TIMEOUT_MS,
    `worker consumption of ${name}`,
  );
  return { ...completed, scheduledAt };
}

async function seedPhantomLease(client, databaseSchema, name, expiresInMs) {
  await client.query(
    `
      INSERT INTO "${databaseSchema}"."BackgroundJobLease" (
        "name", "ownerToken", "fence", "heartbeatAt", "leaseExpiresAt", "updatedAt"
      ) VALUES (
        $1, 'terminated-process-proof-owner', 1,
        CURRENT_TIMESTAMP - INTERVAL '2 minutes',
        CURRENT_TIMESTAMP + $2::double precision * INTERVAL '1 millisecond',
        CURRENT_TIMESTAMP
      )
      ON CONFLICT ("name") DO UPDATE SET
        "ownerToken" = EXCLUDED."ownerToken",
        "fence" = "BackgroundJobLease"."fence" + 1,
        "heartbeatAt" = EXCLUDED."heartbeatAt",
        "leaseExpiresAt" = EXCLUDED."leaseExpiresAt",
        "updatedAt" = EXCLUDED."updatedAt"
    `,
    [name, expiresInMs],
  );
}

function assertExecutedCounters(completed, counters) {
  if (completed.returnvalue?.executed !== true) {
    throw new Error(
      `${completed.name} did not execute: ${JSON.stringify(completed.returnvalue)}`,
    );
  }
  for (const counter of counters) {
    if (typeof completed.returnvalue.detail?.[counter] !== 'number') {
      throw new Error(
        `${completed.name} is missing counter ${counter}: ${JSON.stringify(completed.returnvalue)}`,
      );
    }
  }
}

async function assertAbsentWatermarks(client, databaseSchema, names) {
  const watermarkNames = names.map((name) => `scheduler:${name}`);
  const result = await client.query(
    `SELECT "name" FROM "${databaseSchema}"."BackgroundJobWatermark" WHERE "name" = ANY($1::text[])`,
    [watermarkNames],
  );
  if (result.rows.length > 0) {
    throw new Error(
      `Disabled Sinapse cycles left durable watermark rows: ${result.rows
        .map((row) => String(row.name))
        .join(', ')}`,
    );
  }
  return Object.fromEntries(watermarkNames.map((name) => [name, null]));
}

function assertDisabledByProductionWall(completed) {
  if (
    completed.returnvalue?.executed !== false ||
    completed.returnvalue?.reason !== 'disabled'
  ) {
    throw new Error(
      `${completed.name} escaped the production AI wall: ${JSON.stringify(completed.returnvalue)}`,
    );
  }
}

function assertProcessRunning(state) {
  if (state.child.exitCode !== null || state.child.signalCode !== null) {
    throw new Error(
      `${state.label} exited before completing the proof (${state.child.exitCode ?? state.child.signalCode})`,
    );
  }
}

function waitForExit(state, requireSuccess = false) {
  if (state.child.exitCode !== null || state.child.signalCode !== null) {
    return Promise.resolve(processExitResult(state, requireSuccess));
  }
  return new Promise((resolve, reject) => {
    state.child.once('error', reject);
    state.child.once('exit', () => {
      try {
        resolve(processExitResult(state, requireSuccess));
      } catch (error) {
        reject(error);
      }
    });
  });
}

function processExitResult(state, requireSuccess) {
  if (requireSuccess && state.child.exitCode !== 0) {
    throw new Error(
      `${state.label} failed with exit ${String(state.child.exitCode)}\n${state.stderr || state.stdout}`,
    );
  }
  return state.child.exitCode;
}

async function terminateProcess(state) {
  if (
    !state ||
    state.child.exitCode !== null ||
    state.child.signalCode !== null
  ) {
    return;
  }
  state.child.kill('SIGTERM');
  try {
    await withTimeout(
      waitForExit(state),
      3_000,
      `${state.label} graceful shutdown`,
    );
  } catch {
    state.child.kill('SIGKILL');
    await withTimeout(
      waitForExit(state),
      3_000,
      `${state.label} forced shutdown`,
    ).catch(() => undefined);
  }
}

async function deleteNamespacedRedisKeys(client, prefix) {
  if (!/^mawall-process-proof-[a-f0-9]{20}$/.test(prefix)) {
    throw new Error(`Refusing Redis cleanup for unsafe prefix ${prefix}`);
  }
  let cursor = '0';
  let deleted = 0;
  do {
    const [nextCursor, keys] = await client.scan(
      cursor,
      'MATCH',
      `${prefix}:*`,
      'COUNT',
      200,
    );
    cursor = nextCursor;
    if (keys.length > 0) deleted += await client.unlink(...keys);
  } while (cursor !== '0');

  const leftovers = await client.keys(`${prefix}:*`);
  if (leftovers.length > 0) {
    throw new Error(
      `Redis namespace still contains ${leftovers.length} key(s)`,
    );
  }
  console.log(
    `[background-jobs-proof] Removed ${deleted} namespaced Redis key(s).`,
  );
}

async function availablePorts(count) {
  const servers = [];
  try {
    for (let index = 0; index < count; index += 1) {
      const server = createServer();
      servers.push(server);
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
      });
    }
    const ports = servers.map((server) => {
      const address = server.address();
      return typeof address === 'object' && address ? address.port : null;
    });
    if (ports.some((port) => !port) || new Set(ports).size !== count) {
      throw new Error('Unable to allocate unique process-proof ports');
    }
    return ports;
  } finally {
    await Promise.all(
      servers.map(
        (server) => new Promise((resolve) => server.close(() => resolve())),
      ),
    );
  }
}

function withTimeout(promise, timeoutMs, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => {
        const description = typeof label === 'function' ? label() : label;
        reject(new Error(`${description} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      timer.unref();
    }),
  ]).finally(() => clearTimeout(timer));
}

function printProcessTail(state) {
  if (!state) return;
  const output = [state.stdout, state.stderr].filter(Boolean).join('\n').trim();
  if (output) {
    console.error(`[${state.label} output]\n${output.slice(-8_000)}`);
  }
}
