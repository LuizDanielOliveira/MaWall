import type { TelemetryHandle } from './telemetry';
import { resolveBuildIdentity } from '../config/build-identity';

type ShutdownSignal = 'SIGINT' | 'SIGTERM';
type SignalHandler = () => void;

type SignalTarget = {
  exitCode?: number;
  exit?(code: number): unknown;
  once(signal: ShutdownSignal, handler: SignalHandler): unknown;
  removeListener(signal: ShutdownSignal, handler: SignalHandler): unknown;
};

type ClosableApplication = {
  close(): Promise<void>;
};

type ShutdownLog = (event: string, signal: ShutdownSignal) => void;

const DEFAULT_GRACEFUL_SHUTDOWN_TIMEOUT_MS = 30_000;
const APPLICATION_CLOSE_BUDGET_RATIO = 2 / 3;

export type GracefulShutdownController = {
  dispose(): void;
  shutdown(signal: ShutdownSignal): Promise<void>;
};

function defaultLog(event: string, signal: ShutdownSignal) {
  console.info(
    JSON.stringify({
      event,
      signal,
      releaseSha: resolveBuildIdentity(process.env).commit,
    }),
  );
}

export function installGracefulShutdown(
  application: ClosableApplication,
  telemetry: Pick<TelemetryHandle, 'shutdown'>,
  options: {
    component?: 'api' | 'worker';
    signalTarget?: SignalTarget;
    log?: ShutdownLog;
    timeoutMs?: number;
  } = {},
): GracefulShutdownController {
  const signalTarget = options.signalTarget ?? process;
  const log = options.log ?? defaultLog;
  const component = options.component ?? 'api';
  const timeoutMs = normalizeShutdownTimeout(options.timeoutMs);
  let shutdownPromise: Promise<void> | undefined;

  const handlers = new Map<ShutdownSignal, SignalHandler>();
  const dispose = () => {
    for (const [signal, handler] of handlers) {
      signalTarget.removeListener(signal, handler);
    }
    handlers.clear();
  };

  const shutdown = (signal: ShutdownSignal) => {
    shutdownPromise ??= (async () => {
      log(`${component}.shutdown.started`, signal);
      const applicationBudgetMs = Math.max(
        1,
        Math.floor(timeoutMs * APPLICATION_CLOSE_BUDGET_RATIO),
      );
      const telemetryBudgetMs = Math.max(1, timeoutMs - applicationBudgetMs);
      let stageTimedOut = false;
      let failed = false;
      const forceExitTimer = setTimeout(() => {
        signalTarget.exitCode = 1;
        log(`${component}.shutdown.forced`, signal);
        signalTarget.exit?.(1);
      }, timeoutMs);

      try {
        const applicationResult = await settleShutdownStage(
          Promise.resolve().then(() => application.close()),
          applicationBudgetMs,
        );
        failed ||= applicationResult.failed;
        stageTimedOut ||= applicationResult.timedOut;

        const telemetryResult = await settleShutdownStage(
          Promise.resolve().then(() => telemetry.shutdown()),
          telemetryBudgetMs,
        );
        failed ||= telemetryResult.failed;
        stageTimedOut ||= telemetryResult.timedOut;
      } finally {
        dispose();
        // Depois de um timeout, a Promise original continua potencialmente
        // segurando sockets/queries. O watchdog permanece referenciado e força
        // a saida no limite global; apenas conclusoes reais podem desarma-lo.
        if (!stageTimedOut) clearTimeout(forceExitTimer);
      }

      if (failed) throw new Error('Graceful shutdown failed');
      log(`${component}.shutdown.completed`, signal);
    })();
    return shutdownPromise;
  };

  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    const handler = () => {
      void shutdown(signal).catch(() => {
        signalTarget.exitCode = 1;
        log(`${component}.shutdown.failed`, signal);
      });
    };
    handlers.set(signal, handler);
    signalTarget.once(signal, handler);
  }

  return { dispose, shutdown };
}

type ShutdownStageResult = {
  failed: boolean;
  timedOut: boolean;
};

class ShutdownStageTimeout extends Error {
  constructor() {
    super('Graceful shutdown stage timed out');
    this.name = 'ShutdownStageTimeout';
  }
}

async function settleShutdownStage(
  operation: Promise<void>,
  timeoutMs: number,
): Promise<ShutdownStageResult> {
  // O race nao cancela a operacao. Observe a Promise original para que uma
  // rejeicao posterior ao deadline nunca vire unhandledRejection.
  void operation.catch(() => undefined);
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ShutdownStageTimeout()), timeoutMs);
      }),
    ]);
    return { failed: false, timedOut: false };
  } catch (error) {
    return {
      failed: true,
      timedOut: error instanceof ShutdownStageTimeout,
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function normalizeShutdownTimeout(value: number | undefined) {
  if (value === undefined || !Number.isFinite(value)) {
    return DEFAULT_GRACEFUL_SHUTDOWN_TIMEOUT_MS;
  }
  return Math.min(Math.max(Math.trunc(value), 100), 120_000);
}
