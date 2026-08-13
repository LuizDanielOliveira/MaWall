import {
  installGracefulShutdown,
  type GracefulShutdownController,
} from './telemetry/graceful-shutdown';
import { startTelemetry, type TelemetryHandle } from './telemetry/telemetry';
import { assertTenantGuardEntrypoint } from './config/tenant-guard-entrypoint';

type ApiApplication = {
  close(): Promise<void>;
};

type ApiModule = {
  bootstrapApi(): Promise<ApiApplication>;
};

export type ApiEntrypointDependencies = {
  installShutdown?: (
    application: ApiApplication,
    telemetry: Pick<TelemetryHandle, 'shutdown'>,
  ) => GracefulShutdownController;
  loadApi?: () => Promise<ApiModule>;
  startTracing?: (environment: NodeJS.ProcessEnv) => TelemetryHandle;
};

export type RunningApi = {
  application: ApiApplication;
  shutdown: GracefulShutdownController;
  telemetry: TelemetryHandle;
};

/** O import do Nest/AppModule acontece somente depois que o SDK iniciou. */
export async function startApi(
  environment: NodeJS.ProcessEnv = process.env,
  dependencies: ApiEntrypointDependencies = {},
): Promise<RunningApi> {
  assertTenantGuardEntrypoint(environment, 'api');
  const startTracing = dependencies.startTracing ?? startTelemetry;
  const loadApi = dependencies.loadApi ?? (() => import('./api.bootstrap.js'));
  const installShutdown =
    dependencies.installShutdown ?? installGracefulShutdown;

  const telemetry = startTracing(environment);
  try {
    const apiModule = await loadApi();
    const application = await apiModule.bootstrapApi();
    const shutdown = installShutdown(application, telemetry);
    return { application, shutdown, telemetry };
  } catch (error) {
    try {
      await telemetry.shutdown();
    } catch {
      // O erro do bootstrap é a causa primária; o flush já foi sinalizado.
    }
    throw error;
  }
}
