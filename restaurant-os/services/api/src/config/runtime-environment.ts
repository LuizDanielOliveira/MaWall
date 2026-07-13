import { config as loadDotenv } from 'dotenv';
import { resolve } from 'node:path';

export type RuntimeComponent = 'api' | 'worker';

/** Carrega .env antes do SDK e preserva variaveis do orquestrador. */
export function loadRuntimeEnvironment(
  component: RuntimeComponent,
  environment: NodeJS.ProcessEnv = process.env,
  cwd = process.cwd(),
) {
  const orchestratorServiceName = environment.OTEL_SERVICE_NAME?.trim();
  loadDotenv({
    path: resolve(cwd, '.env'),
    processEnv: environment,
    override: false,
    quiet: true,
  });

  if (component === 'worker' && !orchestratorServiceName) {
    environment.OTEL_SERVICE_NAME =
      environment.OTEL_WORKER_SERVICE_NAME?.trim() || 'restaurant-os-worker';
  }

  return environment;
}
