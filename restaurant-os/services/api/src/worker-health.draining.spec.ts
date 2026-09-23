import { BackgroundJobsService } from './background-jobs/background-jobs.service';
import { KafkaInboxConsumerService } from './domain-events/kafka-inbox-consumer.service';
import { RedisRealtimeEffectPublisher } from './domain-events/redis-realtime-effect.publisher';
import { PrismaService } from './database/prisma.service';
import { createShutdownState } from './telemetry/shutdown-state';
import {
  startWorkerHealthServer,
  type WorkerHealthHandle,
} from './worker-health';

/**
 * O health server do worker responde `draining` durante o atraso de drenagem
 * do shutdown — antes de `health.close()` e de `application.close()`. Mesmo
 * contrato da API: readiness 503 explicita, liveness intacta.
 */
describe('worker /health/ready em draining', () => {
  let handle: WorkerHealthHandle | null = null;

  afterEach(async () => {
    await handle?.close();
    handle = null;
  });

  it('responde 503 {status: draining} sem sondar o banco e mantem live 200', async () => {
    const probeReadiness = jest.fn().mockResolvedValue([{ '?column?': 1 }]);
    const services = new Map<unknown, unknown>([
      [BackgroundJobsService, { status: () => ({ ready: true }) }],
      [KafkaInboxConsumerService, { status: () => ({ state: 'disabled' }) }],
      [RedisRealtimeEffectPublisher, { isReady: () => false }],
      [PrismaService, { probeReadiness }],
    ]);
    const application = {
      get<T>(token: unknown): T {
        return services.get(token) as T;
      },
    };
    const state = createShutdownState();
    handle = await startWorkerHealthServer(
      application,
      {
        PORT: '0',
        LISTEN_HOST: '127.0.0.1',
        NODE_ENV: 'production',
        BACKGROUND_JOBS_ROLE: 'worker',
        BACKGROUND_JOBS_MODE: 'queue',
        BACKGROUND_JOBS_WORKER_LANES: 'critical',
        FLEET_PROCESS_ROLE: 'critical',
      },
      { shutdownState: state },
    );
    const base = `http://127.0.0.1:${handle.port}`;

    const antes = await fetch(`${base}/health/ready`);
    expect(antes.status).toBe(200);
    expect(probeReadiness).toHaveBeenCalledTimes(1);

    state.beginDraining();
    const ready = await fetch(`${base}/health/ready`);
    const live = await fetch(`${base}/health/live`);

    expect(ready.status).toBe(503);
    expect(await ready.json()).toEqual({
      status: 'draining',
      component: 'worker-critical',
      role: 'critical',
    });
    expect(probeReadiness).toHaveBeenCalledTimes(1);
    expect(live.status).toBe(200);
  });
});
