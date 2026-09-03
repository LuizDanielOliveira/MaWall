import {
  computeConfigFingerprint,
  resolveBuildIdentity,
} from './config/build-identity';
import {
  resolveComponent,
  resolveFleetRole,
} from './observability/fleet-registry.service';
import {
  installGracefulShutdown,
  type GracefulShutdownController,
} from './telemetry/graceful-shutdown';
import { startTelemetry, type TelemetryHandle } from './telemetry/telemetry';
import { configureWorkerEnvironment } from './worker-environment';
import { assertTenantGuardEntrypoint } from './config/tenant-guard-entrypoint';

type WorkerApplication = { close(): Promise<void> };
type WorkerModule = { bootstrapWorker(): Promise<WorkerApplication> };

export type WorkerEntrypointDependencies = {
  installShutdown?: (
    application: WorkerApplication,
    telemetry: Pick<TelemetryHandle, 'shutdown'>,
    options: { component: 'worker'; environment: NodeJS.ProcessEnv },
  ) => GracefulShutdownController;
  loadWorker?: () => Promise<WorkerModule>;
  startTracing?: (environment: NodeJS.ProcessEnv) => TelemetryHandle;
  startHealth?: (
    application: WorkerApplication,
    environment: NodeJS.ProcessEnv,
  ) => Promise<{ close(): Promise<void> }>;
  logBoot?: (payload: Record<string, unknown>) => void;
};

export async function startWorker(
  environment: NodeJS.ProcessEnv = process.env,
  dependencies: WorkerEntrypointDependencies = {},
) {
  // Configura role e service.name antes de carregar Nest, Prisma ou pg.
  configureWorkerEnvironment(environment);
  assertTenantGuardEntrypoint(
    environment,
    environment.KAFKA_CONSUMER_ENABLED === 'true' ? 'consumer' : 'worker',
  );
  const startTracing = dependencies.startTracing ?? startTelemetry;
  const loadWorker =
    dependencies.loadWorker ?? (() => import('./worker-bootstrap.js'));
  const installShutdown =
    dependencies.installShutdown ?? installGracefulShutdown;
  const telemetry = startTracing(environment);

  try {
    const workerModule = await loadWorker();
    const application = await workerModule.bootstrapWorker();
    const health =
      environment.WORKER_HEALTH_ENABLED === 'true'
        ? await (
            dependencies.startHealth ??
            (async (workerApplication, workerEnvironment) => {
              const { startWorkerHealthServer } =
                await import('./worker-health.js');
              return startWorkerHealthServer(
                workerApplication as never,
                workerEnvironment,
              );
            })
          )(application, environment)
        : null;
    const managedApplication = health
      ? {
          close: async () => {
            await health.close();
            await application.close();
          },
        }
      : application;
    // Identidade de release no PRIMEIRO segundo de vida, em JSON estruturado:
    // e o que permite responder "qual build estava rodando as 14h?" so com o
    // log — sem depender de a rota /health/version ter sido consultada a tempo
    // (ela exige METRICS_TOKEN e um chamador interessado; o log nao).
    const identity = resolveBuildIdentity(environment);
    const logBoot =
      dependencies.logBoot ??
      ((payload: Record<string, unknown>) =>
        console.info(JSON.stringify(payload)));
    logBoot({
      event: 'worker.boot',
      component: resolveComponent(environment),
      role: resolveFleetRole(environment),
      lanes: environment.BACKGROUND_JOBS_WORKER_LANES || null,
      commit: identity.commit,
      commitSource: identity.commitSource,
      builtAt: identity.builtAt,
      migrationHead: identity.migrationHead,
      schemaFingerprint: identity.schemaFingerprint,
      configFingerprint: computeConfigFingerprint(environment),
    });
    // O orcamento de encerramento sai do ambiente ja configurado pelo profile:
    // worker BullMQ recebe drenagem + lockDuration + reserva de flush, para
    // que um job em voo termine antes do watchdog; o consumer Kafka (jobs
    // `off`) fica no orcamento curto. Ver graceful-shutdown.ts.
    const shutdown = installShutdown(managedApplication, telemetry, {
      component: 'worker',
      environment,
    });
    return { application: managedApplication, shutdown, telemetry, health };
  } catch (error) {
    try {
      await telemetry.shutdown();
    } catch {
      // O erro de bootstrap continua sendo a causa primária.
    }
    throw error;
  }
}
