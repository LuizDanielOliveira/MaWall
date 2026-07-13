import type { TelemetryHandle } from './telemetry';

type ShutdownSignal = 'SIGINT' | 'SIGTERM';
type SignalHandler = () => void;

type SignalTarget = {
  exitCode?: number;
  once(signal: ShutdownSignal, handler: SignalHandler): unknown;
  removeListener(signal: ShutdownSignal, handler: SignalHandler): unknown;
};

type ClosableApplication = {
  close(): Promise<void>;
};

type ShutdownLog = (event: string, signal: ShutdownSignal) => void;

export type GracefulShutdownController = {
  dispose(): void;
  shutdown(signal: ShutdownSignal): Promise<void>;
};

function defaultLog(event: string, signal: ShutdownSignal) {
  console.info(JSON.stringify({ event, signal }));
}

export function installGracefulShutdown(
  application: ClosableApplication,
  telemetry: Pick<TelemetryHandle, 'shutdown'>,
  options: {
    component?: 'api' | 'worker';
    signalTarget?: SignalTarget;
    log?: ShutdownLog;
  } = {},
): GracefulShutdownController {
  const signalTarget = options.signalTarget ?? process;
  const log = options.log ?? defaultLog;
  const component = options.component ?? 'api';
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
      let failed = false;
      try {
        await application.close();
      } catch {
        failed = true;
      }

      try {
        await telemetry.shutdown();
      } catch {
        failed = true;
      }

      dispose();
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
