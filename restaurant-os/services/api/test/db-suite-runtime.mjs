import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';

export const DEFAULT_DIAGNOSTIC_TIMEOUT_MS = 8 * 60 * 1_000;

export function databaseSuiteEnvironment(environment) {
  // O banco descartavel ja usa UTC. pg interpreta TIMESTAMP sem fuso no TZ
  // do processo, enquanto PrismaPg o normaliza em UTC. Migrações, Jest e
  // seus filhos precisam compartilhar esse contrato sem mudar o host.
  return { ...environment, TZ: 'UTC' };
}

export class ChildProcessTimeoutError extends Error {
  constructor(timeoutMs) {
    super(`Database suite child exceeded ${timeoutMs} ms.`);
    this.name = 'ChildProcessTimeoutError';
    this.timeoutMs = timeoutMs;
  }
}

export class ChildProcessInterruptedError extends Error {
  constructor(signal) {
    super(`Database suite interrupted by ${signal}.`);
    this.name = 'ChildProcessInterruptedError';
    this.signal = signal;
  }
}

export function parseDbSuiteOptions(argumentsList) {
  const jestArguments = [];
  let diagnostic = false;
  let timeoutMs = null;
  let outputPath = null;

  for (let index = 0; index < argumentsList.length; index += 1) {
    const argument = argumentsList[index];
    if (argument === '--db-suite-diagnostic') {
      diagnostic = true;
      continue;
    }
    if (argument === '--db-suite-timeout-ms') {
      timeoutMs = parsePositiveInteger(
        argumentsList[index + 1],
        '--db-suite-timeout-ms',
      );
      index += 1;
      continue;
    }
    if (argument.startsWith('--db-suite-timeout-ms=')) {
      timeoutMs = parsePositiveInteger(
        argument.slice('--db-suite-timeout-ms='.length),
        '--db-suite-timeout-ms',
      );
      continue;
    }
    if (argument === '--db-suite-output') {
      outputPath = requireValue(argumentsList[index + 1], '--db-suite-output');
      index += 1;
      continue;
    }
    if (argument.startsWith('--db-suite-output=')) {
      outputPath = requireValue(
        argument.slice('--db-suite-output='.length),
        '--db-suite-output',
      );
      continue;
    }
    jestArguments.push(argument);
  }

  if (!diagnostic && (timeoutMs !== null || outputPath !== null)) {
    throw new Error(
      '--db-suite-timeout-ms and --db-suite-output require --db-suite-diagnostic.',
    );
  }
  if (!diagnostic && hasOption(jestArguments, '--forceExit')) {
    throw new Error(
      '--forceExit is diagnostic-only. Use --db-suite-diagnostic explicitly.',
    );
  }

  return {
    diagnostic,
    timeoutMs: diagnostic ? (timeoutMs ?? DEFAULT_DIAGNOSTIC_TIMEOUT_MS) : null,
    outputPath,
    jestArguments,
  };
}

export function diagnosticJestArguments(reporterPath, jestArguments) {
  return [
    ...withoutOptions(jestArguments, {
      flags: ['--forceExit', '--detectOpenHandles'],
      values: ['--openHandlesTimeout', '--reporters'],
    }),
    '--detectOpenHandles',
    '--openHandlesTimeout=5000',
    '--reporters=default',
    `--reporters=${reporterPath}`,
    '--forceExit',
  ];
}

export async function executeDisposableDatabaseRun({
  createDatabase,
  migrate,
  runSuite,
  dropDatabase,
  onPhase = async () => {},
}) {
  let databaseCreated = false;
  let operationError = null;
  let cleanupError = null;

  try {
    await onPhase('database-creating');
    await createDatabase(() => {
      databaseCreated = true;
    });
    // Callbacks antigos/test doubles que nao precisam do marco continuam
    // seguros: uma resolucao normal significa que CREATE terminou.
    databaseCreated = true;
    await onPhase('database-created');
    await onPhase('migrating');
    await migrate();
    await onPhase('migrated');
    await onPhase('suite-running');
    await runSuite();
    await onPhase('suite-complete');
  } catch (error) {
    operationError = error;
  } finally {
    if (databaseCreated) {
      let cleanupPhaseError = null;
      try {
        await onPhase('database-dropping');
      } catch (error) {
        cleanupPhaseError = error;
      }
      try {
        await dropDatabase();
        await onPhase('database-dropped');
      } catch (error) {
        cleanupError = error;
        try {
          await onPhase('database-drop-failed');
        } catch {
          // Preserva o erro de cleanup original, que e o acionavel.
        }
      }
      cleanupError ??= cleanupPhaseError;
    }
  }

  if (operationError && cleanupError) {
    throw new AggregateError(
      [operationError, cleanupError],
      'Database suite failed and its disposable database cleanup also failed.',
    );
  }
  if (cleanupError) throw cleanupError;
  if (operationError) throw operationError;
}

export function installProcessSignalHandlers(
  abortController,
  { target = process, onSignal = () => {} } = {},
) {
  const handlers = new Map();
  for (const signal of ['SIGINT', 'SIGTERM']) {
    const handler = () => {
      if (abortController.signal.aborted) return;
      const error = new ChildProcessInterruptedError(signal);
      onSignal(signal, error);
      abortController.abort(error);
    };
    handlers.set(signal, handler);
    target.on(signal, handler);
  }
  return () => {
    for (const [signal, handler] of handlers) target.off(signal, handler);
  };
}

export async function runManagedChild({
  executable,
  args,
  spawnOptions,
  timeoutMs = null,
  signal,
  spawnChild = spawn,
  terminateChild = terminateProcessTree,
  onSpawn = () => {},
}) {
  if (signal?.aborted) throw abortReason(signal);

  const child = spawnChild(executable, args, spawnOptions);
  onSpawn(child);

  return new Promise((resolve, reject) => {
    let settled = false;
    let terminationReason = null;
    let timeout = null;

    const cleanup = () => {
      if (timeout) clearTimeout(timeout);
      signal?.removeEventListener('abort', onAbort);
    };
    const settle = (operation) => {
      if (settled) return;
      settled = true;
      cleanup();
      operation();
    };
    const requestTermination = (reason) => {
      if (terminationReason) return;
      terminationReason = reason;
      void Promise.resolve(terminateChild(child)).catch((error) => {
        if (!isChildExited(child)) child.kill?.('SIGKILL');
        if (!terminationReason.cause) terminationReason.cause = error;
      });
    };
    const onAbort = () => requestTermination(abortReason(signal));

    child.once('error', (error) => settle(() => reject(error)));
    child.once('exit', (code, childSignal) => {
      settle(() => {
        if (terminationReason) {
          reject(terminationReason);
        } else if (code === 0) {
          resolve();
        } else {
          reject(
            new Error(
              `Child process failed (${childSignal ?? `exit ${code}`}).`,
            ),
          );
        }
      });
    });

    signal?.addEventListener('abort', onAbort, { once: true });
    if (timeoutMs !== null) {
      timeout = setTimeout(
        () => requestTermination(new ChildProcessTimeoutError(timeoutMs)),
        timeoutMs,
      );
    }
  });
}

export async function terminateProcessTree(child) {
  if (!child?.pid || isChildExited(child)) return;

  if (process.platform === 'win32') {
    await spawnAndWait('taskkill.exe', ['/PID', String(child.pid), '/T', '/F']);
    return;
  }

  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    child.kill?.('SIGTERM');
  }
  if (await waitForChildExit(child, 2_000)) return;
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    child.kill?.('SIGKILL');
  }
}

function spawnAndWait(executable, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      shell: false,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.once('error', reject);
    child.once('exit', (code) => {
      if (code === 0 || code === 128) resolve();
      else reject(new Error(`${executable} failed (exit ${code}).`));
    });
  });
}

function waitForChildExit(child, timeoutMs) {
  if (isChildExited(child)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timeout = setTimeout(() => {
      child.off('exit', onExit);
      resolve(false);
    }, timeoutMs);
    const onExit = () => {
      clearTimeout(timeout);
      resolve(true);
    };
    child.once('exit', onExit);
  });
}

function isChildExited(child) {
  return child.exitCode !== null || child.signalCode !== null;
}

function abortReason(signal) {
  return signal?.reason instanceof Error
    ? signal.reason
    : new ChildProcessInterruptedError('abort');
}

function parsePositiveInteger(value, option) {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`${option} requires a positive integer.`);
  }
  return parsed;
}

function requireValue(value, option) {
  if (!value || value.startsWith('--')) {
    throw new Error(`${option} requires a value.`);
  }
  return value;
}

function hasOption(args, option) {
  return args.some(
    (argument) => argument === option || argument.startsWith(`${option}=`),
  );
}

function withoutOptions(args, { flags, values }) {
  const result = [];
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    const flag = flags.find(
      (candidate) =>
        argument === candidate || argument.startsWith(`${candidate}=`),
    );
    if (flag) continue;
    const option = values.find(
      (candidate) =>
        argument === candidate || argument.startsWith(`${candidate}=`),
    );
    if (!option) {
      result.push(argument);
      continue;
    }
    if (argument === option) index += 1;
  }
  return result;
}

// Exportado apenas para os testes de lifecycle sem subprocesso real.
export class FakeChildProcess extends EventEmitter {
  pid = 1;
  exitCode = null;
  signalCode = null;
}
