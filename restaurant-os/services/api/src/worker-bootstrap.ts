import { Logger, type Type } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

type WorkerAppModuleLoader = () => Promise<{ AppModule: Type<unknown> }>;
type WorkerContextFactory = (
  appModule: Type<unknown>,
) => Promise<{ enableShutdownHooks(): void }>;

const DISABLED_API_TIMERS = [
  'OUTBOX_RELAY_ENABLED',
  'LOAD_MONITOR_ENABLED',
  'PATTERN_MONITOR_ENABLED',
  'OUTCOME_MONITOR_ENABLED',
  'CONSOLIDATION_MONITOR_ENABLED',
  'INITIATIVE_MONITOR_ENABLED',
  'ALERTS_ENGINE_ENABLED',
] as const;

/**
 * Must run before AppModule is imported: ConfigModule.forRoot() evaluates the
 * environment while that module is loaded.
 */
export function configureWorkerEnvironment(
  environment: NodeJS.ProcessEnv = process.env,
) {
  environment.BACKGROUND_JOBS_ROLE = 'worker';
  if (
    !environment.BACKGROUND_JOBS_MODE ||
    environment.BACKGROUND_JOBS_MODE === 'auto'
  ) {
    environment.BACKGROUND_JOBS_MODE = 'queue';
  }

  for (const variable of DISABLED_API_TIMERS) {
    environment[variable] = 'false';
  }
}

export async function bootstrapWorker(
  loadAppModule: WorkerAppModuleLoader = () => import('./app.module.js'),
  createApplicationContext: WorkerContextFactory = (appModule) =>
    NestFactory.createApplicationContext(appModule),
) {
  configureWorkerEnvironment();

  // This dynamic boundary is a correctness requirement, not a lazy-load
  // optimization. Importing AppModule above the environment setup can make a
  // dedicated production worker resolve itself as an API process.
  const { AppModule } = await loadAppModule();
  const app = await createApplicationContext(AppModule);
  app.enableShutdownHooks();
  Logger.log('Background worker iniciado', 'WorkerBootstrap');

  return app;
}
