import {
  installGracefulShutdown,
  type GracefulShutdownController,
} from './telemetry/graceful-shutdown';
import { startTelemetry, type TelemetryHandle } from './telemetry/telemetry';
import { configureWorkerEnvironment } from './worker-environment';

type WorkerApplication = { close(): Promise<void> };
type WorkerModule = { bootstrapWorker(): Promise<WorkerApplication> };

export type WorkerEntrypointDependencies = {
  installShutdown?: (
    application: WorkerApplication,
    telemetry: Pick<TelemetryHandle, 'shutdown'>,
    options: { component: 'worker' },
  ) => GracefulShutdownController;
  loadWorker?: () => Promise<WorkerModule>;
  startTracing?: (environment: NodeJS.ProcessEnv) => TelemetryHandle;
  startHealth?: (
    application: WorkerApplication,
    environment: NodeJS.ProcessEnv,
  ) => Promise<{ close(): Promise<void> }>;
};

export async function startWorker(
  environment: NodeJS.ProcessEnv = process.env,
  dependencies: WorkerEntrypointDependencies = {},
) {
  // Configura role e service.name antes de carregar Nest, Prisma ou pg.
  configureWorkerEnvironment(environment);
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
    const shutdown = installShutdown(managedApplication, telemetry, {
      component: 'worker',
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
