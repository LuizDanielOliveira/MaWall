import { loadRuntimeEnvironment } from './config/runtime-environment';

loadRuntimeEnvironment('worker');

void import('./worker-entrypoint.js')
  .then(({ startWorker }) => startWorker())
  .catch(() => {
    console.error(JSON.stringify({ event: 'worker.bootstrap.failed' }));
    process.exitCode = 1;
  });
