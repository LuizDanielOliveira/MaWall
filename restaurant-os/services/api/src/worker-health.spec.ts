import { BackgroundJobsService } from './background-jobs/background-jobs.service';
import { KafkaInboxConsumerService } from './domain-events/kafka-inbox-consumer.service';
import { RedisRealtimeEffectPublisher } from './domain-events/redis-realtime-effect.publisher';
import { PrismaService } from './database/prisma.service';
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
    ).toMatchObject({ ready: true });
    expect(
      workerReadiness({
        kafkaProfile: true,
        kafkaState: 'up',
        realtimeReady: false,
        backgroundReady: true,
      }),
    ).toMatchObject({ ready: false });
    expect(
      workerReadiness({
        kafkaProfile: true,
        kafkaState: 'down',
        realtimeReady: true,
        backgroundReady: true,
      }),
    ).toMatchObject({ ready: false });
  });

  it('uses BullMQ readiness for lane workers', () => {
    expect(
      workerReadiness({
        kafkaProfile: false,
        kafkaState: 'disabled',
        realtimeReady: false,
        backgroundReady: true,
      }),
    ).toMatchObject({ ready: true });
  });

  it('devolve checks causais para o profile Kafka', () => {
    expect(
      workerReadiness({
        kafkaProfile: true,
        kafkaState: 'up',
        realtimeReady: false,
        backgroundReady: false,
      }),
    ).toEqual({
      ready: false,
      checks: {
        kafka: 'up',
        redisRealtime: 'down',
      },
    });
  });

  it('devolve o check BullMQ causal para cada worker de lane', () => {
    expect(
      workerReadiness({
        kafkaProfile: false,
        kafkaState: 'disabled',
        realtimeReady: false,
        backgroundReady: false,
      }),
    ).toEqual({
      ready: false,
      checks: { backgroundJobs: 'down' },
    });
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

  function fakeApplication(
    options: {
      backgroundReady?: boolean;
      kafkaState?: 'disabled' | 'connecting' | 'up' | 'down' | 'closing';
      realtimeReady?: boolean;
      databaseReady?: boolean;
      backgroundThrows?: boolean;
    } = {},
  ) {
    const services = new Map<unknown, unknown>([
      [
        BackgroundJobsService,
        {
          status: () => {
            if (options.backgroundThrows) {
              throw new Error('background status failed');
            }
            return { ready: options.backgroundReady ?? true };
          },
        },
      ],
      [
        KafkaInboxConsumerService,
        { status: () => ({ state: options.kafkaState ?? 'disabled' }) },
      ],
      [
        RedisRealtimeEffectPublisher,
        { isReady: () => options.realtimeReady ?? false },
      ],
      [
        PrismaService,
        {
          probeReadiness: () =>
            options.databaseReady === false
              ? Promise.reject(new Error('database down'))
              : Promise.resolve([{ '?column?': 1 }]),
        },
      ],
    ]);
    return {
      get<T>(serviceToken: unknown): T {
        return services.get(serviceToken) as T;
      },
    };
  }

  async function startServer(
    environment: NodeJS.ProcessEnv,
    options: Parameters<typeof fakeApplication>[0] = {},
  ) {
    handle = await startWorkerHealthServer(fakeApplication(options), {
      PORT: '0',
      LISTEN_HOST: '127.0.0.1',
      ...environment,
    });
    return handle;
  }

  it('rejects an invalid explicit bind instead of exposing a default listener', async () => {
    await expect(
      startServer({ LISTEN_HOST: 'localhost:3000' }),
    ).rejects.toThrow('LISTEN_HOST');
  });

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
    expect(body.role).toBe('critical');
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
    expect(body.role).toBe('kafka');
    expect(body.commit).toBeNull();
    expect(body.commitSource).toBeNull();
  });

  it('mantem live process-only, mas devolve 503 causal quando o worker morreu', async () => {
    const { port } = await startServer(
      {
        NODE_ENV: 'production',
        BACKGROUND_JOBS_ROLE: 'worker',
        BACKGROUND_JOBS_MODE: 'queue',
        BACKGROUND_JOBS_WORKER_LANES: 'critical',
        FLEET_PROCESS_ROLE: 'critical',
      },
      { backgroundReady: false },
    );

    const live = await fetch(`http://127.0.0.1:${port}/health/live`);
    const ready = await fetch(`http://127.0.0.1:${port}/health/ready`);

    expect(live.status).toBe(200);
    expect(await live.json()).toEqual({ status: 'live' });
    expect(ready.status).toBe(503);
    expect(await ready.json()).toEqual({
      status: 'not-ready',
      component: 'worker-critical',
      role: 'critical',
      checks: { database: 'up', backgroundJobs: 'down' },
    });
  });

  it('mantem live verde e reprova ready quando o DB obrigatorio cai', async () => {
    const { port } = await startServer(
      {
        NODE_ENV: 'production',
        BACKGROUND_JOBS_ROLE: 'worker',
        BACKGROUND_JOBS_MODE: 'queue',
        BACKGROUND_JOBS_WORKER_LANES: 'outbound',
        FLEET_PROCESS_ROLE: 'outbound',
      },
      { backgroundReady: true, databaseReady: false },
    );

    const live = await fetch(`http://127.0.0.1:${port}/health/live`);
    const ready = await fetch(`http://127.0.0.1:${port}/health/ready`);

    expect(live.status).toBe(200);
    expect(ready.status).toBe(503);
    expect(await ready.json()).toEqual({
      status: 'not-ready',
      component: 'worker-outbound',
      role: 'outbound',
      checks: { database: 'down', backgroundJobs: 'up' },
    });
  });

  it('converte falha inesperada do handler em 503 sem rejeicao solta', async () => {
    const { port } = await startServer(
      {
        NODE_ENV: 'production',
        BACKGROUND_JOBS_ROLE: 'worker',
        BACKGROUND_JOBS_MODE: 'queue',
        BACKGROUND_JOBS_WORKER_LANES: 'critical',
        FLEET_PROCESS_ROLE: 'critical',
      },
      { backgroundThrows: true },
    );

    const response = await fetch(`http://127.0.0.1:${port}/health/ready`);

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      status: 'not-ready',
      component: 'worker-critical',
      role: 'critical',
      checks: { workerHealthHandler: 'down' },
    });
  });
});
