import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadRuntimeEnvironment } from './runtime-environment';

describe('loadRuntimeEnvironment', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'mawall-runtime-env-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('carrega OTEL sem sobrescrever o valor do orquestrador', async () => {
    await writeFile(
      join(directory, '.env'),
      'OTEL_ENABLED=true\nOTEL_SERVICE_NAME=restaurant-os-from-file\n',
    );
    const environment: NodeJS.ProcessEnv = {
      OTEL_SERVICE_NAME: 'restaurant-os-from-orchestrator',
    };

    loadRuntimeEnvironment('api', environment, directory);

    expect(environment.OTEL_ENABLED).toBe('true');
    expect(environment.OTEL_SERVICE_NAME).toBe(
      'restaurant-os-from-orchestrator',
    );
  });

  it('nao rotula o worker como API por causa do arquivo compartilhado', async () => {
    await writeFile(
      join(directory, '.env'),
      [
        'OTEL_ENABLED=true',
        'OTEL_SERVICE_NAME=restaurant-os-api',
        'OTEL_WORKER_SERVICE_NAME=restaurant-os-worker-local',
      ].join('\n'),
    );
    const environment: NodeJS.ProcessEnv = {};

    loadRuntimeEnvironment('worker', environment, directory);

    expect(environment.OTEL_SERVICE_NAME).toBe('restaurant-os-worker-local');
  });
});
