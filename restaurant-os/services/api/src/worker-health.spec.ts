import { BackgroundJobsService } from './background-jobs/background-jobs.service';
import { KafkaInboxConsumerService } from './domain-events/kafka-inbox-consumer.service';
import { RedisRealtimeEffectPublisher } from './domain-events/redis-realtime-effect.publisher';
import {
  startWorkerHealthServer,
  workerReadiness,
  type WorkerHealthHandle,
} from './worker-health';

describe('workerReadiness', () => {
  it('requires both Kafka consumption and the Redis realtime effect', () => {
    expect(
      workerReadiness({
        kafkaProfile: true,
        kafkaState: 'up',
        realtimeReady: true,
        backgroundReady: false,
      }),
    ).toBe(true);
    expect(
      workerReadiness({
        kafkaProfile: true,
        kafkaState: 'up',
        realtimeReady: false,
        backgroundReady: true,
      }),
    ).toBe(false);
    expect(
      workerReadiness({
        kafkaProfile: true,
        kafkaState: 'down',
        realtimeReady: true,
        backgroundReady: true,
      }),
    ).toBe(false);
  });

  it('uses BullMQ readiness for lane workers', () => {
    expect(
      workerReadiness({
        kafkaProfile: false,
        kafkaState: 'disabled',
        realtimeReady: false,
        backgroundReady: true,
      }),
    ).toBe(true);
  });
});

/**
 * A rota de versao do worker vive fora do Nest, entao nenhum guard global nem o
 * contrato de rotas a cobre — a prova de que ela falha fechada precisa morar
 * aqui, contra o servidor HTTP real.
 */
describe('GET /health/version do worker', () => {
  const token = 'b'.repeat(40);
  const sha = '4fdbbbf561cd6db5883cace22fc64d494e1df585';
  let handle: WorkerHealthHandle | null = null;

  afterEach(async () => {
    await handle?.close();
    handle = null;
  });

  function fakeApplication() {
    const services = new Map<unknown, unknown>([
      [BackgroundJobsService, { status: () => ({ ready: true }) }],
      [KafkaInboxConsumerService, { status: () => ({ state: 'disabled' }) }],
      [RedisRealtimeEffectPublisher, { isReady: () => false }],
    ]);
    return {
      get<T>(serviceToken: unknown): T {
        return services.get(serviceToken) as T;
      },
    };
  }

  async function startServer(environment: NodeJS.ProcessEnv) {
    handle = await startWorkerHealthServer(fakeApplication(), {
      PORT: '0',
      ...environment,
    });
    return handle;
  }

  it('some em producao quando METRICS_TOKEN nao esta configurado', async () => {
    const { port } = await startServer({ NODE_ENV: 'production' });
    const response = await fetch(`http://127.0.0.1:${port}/health/version`);
    expect(response.status).toBe(404);
  });

  it('recusa token errado sem revelar que a rota existe', async () => {
    const { port } = await startServer({
      NODE_ENV: 'production',
      METRICS_TOKEN: token,
      APP_GIT_SHA: sha,
    });
    const response = await fetch(`http://127.0.0.1:${port}/health/version`, {
      headers: { authorization: 'Bearer token-errado' },
    });
    expect(response.status).toBe(404);
    expect(await response.text()).toBe('');
  });

  it('responde identidade completa ao token correto', async () => {
    const { port } = await startServer({
      NODE_ENV: 'production',
      METRICS_TOKEN: token,
      APP_GIT_SHA: sha,
      APP_BUILD_AT: '2026-08-06T12:00:00.000Z',
      BACKGROUND_JOBS_MODE: 'queue',
      BACKGROUND_JOBS_ROLE: 'worker',
      BACKGROUND_JOBS_WORKER_LANES: 'critical',
    });
    const response = await fetch(`http://127.0.0.1:${port}/health/version`, {
      headers: { authorization: `Bearer ${token}` },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const body = (await response.json()) as Record<string, unknown>;
    expect(body.service).toBe('restaurant-os-worker');
    expect(body.component).toBe('worker-critical');
    expect(body.processRole).toBe('worker-critical');
    expect(body.commit).toBe(sha);
    expect(body.commitSource).toBe('APP_GIT_SHA');
    expect(body.builtAt).toBe('2026-08-06T12:00:00.000Z');
    expect(body.configFingerprint).toMatch(/^[0-9a-f]{16}$/);
  });

  it('declara o componente kafka-consumer no profile do consumer', async () => {
    const { port } = await startServer({
      NODE_ENV: 'development',
      BACKGROUND_JOBS_ROLE: 'worker',
      KAFKA_CONSUMER_ENABLED: 'true',
    });
    const response = await fetch(`http://127.0.0.1:${port}/health/version`);

    // Fora de producao sem token a rota fica aberta — a MESMA politica do
    // HealthController da API, provada la e reusada aqui.
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body.component).toBe('kafka-consumer');
    expect(body.commit).toBeNull();
    expect(body.commitSource).toBeNull();
  });
});
