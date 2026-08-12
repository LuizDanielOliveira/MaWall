import { createServer, type Server } from 'node:http';
import { BackgroundJobsService } from './background-jobs/background-jobs.service';
import {
  computeConfigFingerprint,
  observabilityAccessGranted,
  resolveBuildIdentity,
} from './config/build-identity';
import { KafkaInboxConsumerService } from './domain-events/kafka-inbox-consumer.service';
import { RedisRealtimeEffectPublisher } from './domain-events/redis-realtime-effect.publisher';
import { resolveComponent } from './observability/fleet-registry.service';
import { resolveReleaseCapabilities } from './config/release-capabilities';

type WorkerContext = {
  get<T>(token: unknown, options?: { strict?: boolean }): T;
};

export type WorkerHealthHandle = { close(): Promise<void>; port: number };

export async function startWorkerHealthServer(
  application: WorkerContext,
  environment: NodeJS.ProcessEnv = process.env,
): Promise<WorkerHealthHandle> {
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
  const port = safePort(environment.PORT);
  const kafkaProfile = environment.KAFKA_CONSUMER_ENABLED === 'true';
  const processRole = resolveComponent(environment);

  const server = createServer((request, response) => {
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

    const ready = workerReadiness({
      kafkaProfile,
      kafkaState: kafkaConsumer.status().state,
      realtimeReady: realtime.isReady(),
      backgroundReady: background.status().ready,
    });
    json(response, ready ? 200 : 503, {
      status: ready ? 'ready' : 'not-ready',
      component: processRole,
    });
  });
  await listen(server, port);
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
  return input.kafkaProfile
    ? input.kafkaState === 'up' && input.realtimeReady
    : input.backgroundReady;
}

function safePort(value: string | undefined): number {
  const port = Number(value ?? 3000);
  // 0 e valido de proposito: pede porta efemera ao sistema operacional, que e
  // como os testes sobem o servidor sem colidir com nada.
  return Number.isSafeInteger(port) && port >= 0 && port <= 65_535
    ? port
    : 3000;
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

function listen(server: Server, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error) => reject(error);
    server.once('error', onError);
    server.listen(port, '0.0.0.0', () => {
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
