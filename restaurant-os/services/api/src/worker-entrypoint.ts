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
    const shutdown = installShutdown(application, telemetry, {
      component: 'worker',
    });
    return { application, shutdown, telemetry };
  } catch (error) {
    try {
      await telemetry.shutdown();
    } catch {
      // O erro de bootstrap continua sendo a causa primária.
    }
    throw error;
  }
}
