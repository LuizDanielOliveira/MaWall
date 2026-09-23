import { createServer, type Server } from 'node:http';
import { BackgroundJobsService } from './background-jobs/background-jobs.service';
import {
  computeConfigFingerprint,
  observabilityAccessGranted,
  resolveBuildIdentity,
} from './config/build-identity';
import { KafkaInboxConsumerService } from './domain-events/kafka-inbox-consumer.service';
import { RedisRealtimeEffectPublisher } from './domain-events/redis-realtime-effect.publisher';
import { PrismaService } from './database/prisma.service';
import {
  resolveComponent,
  resolveFleetRole,
} from './observability/fleet-registry.service';
import { resolveReleaseCapabilities } from './config/release-capabilities';
import { resolveListenHost } from './config/listen-host';
import {
  processShutdownState,
  type ShutdownState,
} from './telemetry/shutdown-state';

type WorkerContext = {
  get<T>(token: unknown, options?: { strict?: boolean }): T;
};

export type WorkerHealthHandle = { close(): Promise<void>; port: number };

export async function startWorkerHealthServer(
  application: WorkerContext,
  environment: NodeJS.ProcessEnv = process.env,
  options: { shutdownState?: ShutdownState } = {},
): Promise<WorkerHealthHandle> {
  const shutdownState = options.shutdownState ?? processShutdownState;
  const background = application.get<BackgroundJobsService>(
    BackgroundJobsService,
    { strict: false },
  );
  const kafkaConsumer = application.get<KafkaInboxConsumerService>(
    KafkaInboxConsumerService,
    { strict: false },
  );
  const realtime = application.get<RedisRealtimeEffectPublisher>(
    RedisRealtimeEffectPublisher,
    { strict: false },
  );
  const prisma = application.get<PrismaService>(PrismaService, {
    strict: false,
  });
  const port = safePort(environment.PORT);
  const listenHost = resolveListenHost(environment.LISTEN_HOST);
  const databaseTimeoutMs = safeTimeout(environment.HEALTH_DATABASE_TIMEOUT_MS);
  const kafkaProfile = environment.KAFKA_CONSUMER_ENABLED === 'true';
  const processRole = resolveComponent(environment);
  const role = resolveFleetRole(environment);

  const server = createServer((request, response) => {
    void (async () => {
      if (request.method !== 'GET') {
        response.writeHead(405).end();
        return;
      }
      if (request.url === '/health/live') {
        json(response, 200, { status: 'live' });
        return;
      }
      if (request.url === '/health/version') {
        // Esta rota vive FORA do Nest, portanto fora do JwtAuthGuard global e do
        // contrato de rotas publicas (route-authentication-contract.spec.ts).
        // Isso NAO e um furo do fail-closed: a politica e a MESMA funcao usada
        // pelo HealthController da API (observabilityAccessGranted) — em
        // producao sem METRICS_TOKEN a rota responde 404 como se nao existisse,
        // porque commit exato em producao diz a um terceiro quais
        // vulnerabilidades conhecidas se aplicam.
        if (
          !observabilityAccessGranted({
            authorization: request.headers.authorization,
            configuredToken: environment.METRICS_TOKEN,
            nodeEnv: environment.NODE_ENV,
          })
        ) {
          response.writeHead(404).end();
          return;
        }
        const identity = resolveBuildIdentity(environment);
        json(response, 200, {
          service: 'restaurant-os-worker',
          component: processRole,
          processRole,
          role,
          commit: identity.commit,
          commitSource: identity.commitSource,
          builtAt: identity.builtAt,
          migrationHead: identity.migrationHead,
          schemaFingerprint: identity.schemaFingerprint,
          // Sobre o process.env CRU (o worker nao reexpoe o env validado do
          // Nest aqui): comparavel consigo mesmo entre restarts, que e o que a
          // deteccao de deriva precisa. A allowlist garante que segredo nao
          // entra mesmo passando o env inteiro.
          configFingerprint: computeConfigFingerprint(environment),
          featureFlags: resolveReleaseCapabilities(environment),
          timestamp: new Date().toISOString(),
        });
        return;
      }
      if (request.url !== '/health/ready') {
        response.writeHead(404).end();
        return;
      }

      // DRAINING antes de qualquer sonda: o processo recebeu SIGTERM e este
      // servidor ainda esta aberto de proposito, para que a readiness recuse
      // trafego novo de forma explicita enquanto o job em voo termina. A
      // liveness acima continua 200 — o processo esta vivo, so esta saindo.
      if (shutdownState.isDraining()) {
        json(response, 503, {
          status: 'draining',
          component: processRole,
          role,
        });
        return;
      }

      const processReadiness = workerReadiness({
        kafkaProfile,
        kafkaState: kafkaConsumer.status().state,
        realtimeReady: realtime.isReady(),
        backgroundReady: background.status().ready,
      });
      const databaseReady = await probeDatabase(prisma, databaseTimeoutMs);
      const ready = databaseReady && processReadiness.ready;
      json(response, ready ? 200 : 503, {
        status: ready ? 'ready' : 'not-ready',
        component: processRole,
        role,
        checks: {
          database: databaseReady ? 'up' : 'down',
          ...processReadiness.checks,
        },
      });
    })().catch(() => {
      if (response.headersSent) {
        response.destroy();
        return;
      }
      json(response, 503, {
        status: 'not-ready',
        component: processRole,
        role,
        checks: { workerHealthHandler: 'down' },
      });
    });
  });
  await listen(server, port, listenHost);
  const address = server.address();
  return {
    close: () => close(server),
    // Porta REAL: com PORT=0 (testes) o sistema operacional escolhe uma porta
    // efemera e o chamador precisa saber qual foi.
    port: typeof address === 'object' && address ? address.port : port,
  };
}

export function workerReadiness(input: {
  kafkaProfile: boolean;
  kafkaState: ReturnType<KafkaInboxConsumerService['status']>['state'];
  realtimeReady: boolean;
  backgroundReady: boolean;
}) {
  if (input.kafkaProfile) {
    return {
      ready: input.kafkaState === 'up' && input.realtimeReady,
      checks: {
        kafka: input.kafkaState === 'up' ? ('up' as const) : ('down' as const),
        redisRealtime: input.realtimeReady
          ? ('up' as const)
          : ('down' as const),
      },
    };
  }
  return {
    ready: input.backgroundReady,
    checks: {
      backgroundJobs: input.backgroundReady
        ? ('up' as const)
        : ('down' as const),
    },
  };
}

function safePort(value: string | undefined): number {
  const port = Number(value ?? 3000);
  // 0 e valido de proposito: pede porta efemera ao sistema operacional, que e
  // como os testes sobem o servidor sem colidir com nada.
  return Number.isSafeInteger(port) && port >= 0 && port <= 65_535
    ? port
    : 3000;
}

function safeTimeout(value: string | undefined): number {
  const timeoutMs = Number(value ?? 2_000);
  return Number.isSafeInteger(timeoutMs) &&
    timeoutMs >= 100 &&
    timeoutMs <= 10_000
    ? timeoutMs
    : 2_000;
}

async function probeDatabase(
  prisma: PrismaService,
  timeoutMs: number,
): Promise<boolean> {
  let timeout: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      prisma.probeReadiness(),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(
          () => reject(new Error('worker database readiness timeout')),
          timeoutMs,
        );
        timeout.unref?.();
      }),
    ]);
    return true;
  } catch {
    return false;
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

function json(
  response: import('node:http').ServerResponse,
  status: number,
  value: Record<string, unknown>,
) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  response.end(JSON.stringify(value));
}

function listen(server: Server, port: number, host: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error) => reject(error);
    server.once('error', onError);
    server.listen(port, host, () => {
      server.off('error', onError);
      resolve();
    });
  });
}

function close(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections?.();
  });
}
