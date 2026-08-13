import { Logger, type Type } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { configureWorkerEnvironment } from './worker-environment';
import { SafeStructuredLogger } from './observability/structured-logger';

export { configureWorkerEnvironment } from './worker-environment';

type WorkerAppModuleLoader = () => Promise<{ AppModule: Type<unknown> }>;
type WorkerContextFactory = (
  appModule: Type<unknown>,
  options?: { logger: SafeStructuredLogger },
) => Promise<{ close(): Promise<void> }>;

export async function bootstrapWorker(
  loadAppModule: WorkerAppModuleLoader = () => import('./app.module.js'),
  createApplicationContext: WorkerContextFactory = (appModule, options) =>
    NestFactory.createApplicationContext(appModule, options),
) {
  configureWorkerEnvironment();

  // This dynamic boundary is a correctness requirement, not a lazy-load
  // optimization. Importing AppModule above the environment setup can make a
  // dedicated production worker resolve itself as an API process.
  const { AppModule } = await loadAppModule();
  const app = await createApplicationContext(AppModule, {
    logger: new SafeStructuredLogger(),
  });
  Logger.log('Background worker iniciado', 'WorkerBootstrap');

  return app;
}
