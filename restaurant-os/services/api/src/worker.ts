import { loadRuntimeEnvironment } from './config/runtime-environment';
import { resolveBuildIdentity } from './config/build-identity';
import { configureWorkerProfileFromArguments } from './worker-environment';

configureWorkerProfileFromArguments();
loadRuntimeEnvironment('worker');

void import('./worker-entrypoint.js')
  .then(({ startWorker }) => startWorker())
  .catch((error: unknown) => {
    const failure = workerBootstrapFailure(error, process.env);
    process.exitCode = 1;
    process.stderr.write(`${JSON.stringify(failure)}\n`, () => process.exit(1));
  });

export function workerBootstrapFailure(
  error: unknown,
  environment: NodeJS.ProcessEnv = process.env,
) {
  const candidate = error && typeof error === 'object' ? error : {};
  const errorType =
    'name' in candidate &&
    typeof candidate.name === 'string' &&
    /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(candidate.name)
      ? candidate.name
      : 'Error';
  const rawCode = 'code' in candidate ? candidate.code : undefined;
  const errorCode =
    typeof rawCode === 'string'
      ? rawCode.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 64)
      : undefined;
  const debugMessage =
    environment.PROCESS_PROOF_DEBUG_WORKER === 'true'
      ? sanitizedDebugMessage(error)
      : undefined;
  return {
    event: 'worker.bootstrap.failed',
    releaseSha: resolveBuildIdentity(environment).commit,
    errorType,
    ...(errorCode ? { errorCode } : {}),
    ...(debugMessage ? { debugMessage } : {}),
  };
}

function sanitizedDebugMessage(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return message
    .replace(/(postgres(?:ql)?:\/\/)[^@\s]+@/gi, '$1[credentials]@')
    .replace(/(redis(?:s)?:\/\/)[^@\s]+@/gi, '$1[credentials]@')
    .replace(/[A-Fa-f0-9]{32,}/g, '[token]')
    .replace(/[\r\n\t]+/g, ' ')
    .slice(0, 512);
}
