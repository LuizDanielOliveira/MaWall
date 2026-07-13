import { startWorker } from './worker-entrypoint';

void startWorker().catch(() => {
  console.error(JSON.stringify({ event: 'worker.bootstrap.failed' }));
  process.exitCode = 1;
});
