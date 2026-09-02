import {
  DEFAULT_API_GRACEFUL_SHUTDOWN_TIMEOUT_MS,
  DEFAULT_BACKGROUND_JOBS_LOCK_DURATION_MS,
  DEFAULT_DRAIN_DELAY_MS,
  MAX_GRACEFUL_SHUTDOWN_TIMEOUT_MS,
  TELEMETRY_FLUSH_RESERVE_MS,
  installGracefulShutdown,
  planShutdownBudget,
  resolveGracefulShutdownTimeoutMs,
} from './graceful-shutdown';
import { createShutdownState } from './shutdown-state';

class FakeSignalTarget {
  exitCode?: number;
  readonly handlers = new Map<string, () => void>();
  readonly exit = jest.fn();

  once(signal: string, handler: () => void) {
    this.handlers.set(signal, handler);
  }

  removeListener(signal: string, handler: () => void) {
    if (this.handlers.get(signal) === handler) this.handlers.delete(signal);
  }
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

const WORKER_ENV: NodeJS.ProcessEnv = {
  BACKGROUND_JOBS_MODE: 'queue',
  BACKGROUND_JOBS_ROLE: 'worker',
};

describe('graceful shutdown: draining e orcamento alinhado ao lock dos jobs', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  /**
   * O SIGTERM primeiro vira `draining` (readiness 503), e SO DEPOIS do atraso
   * de drenagem a aplicacao fecha. E o intervalo em que o balanceador observa
   * o 503 e para de mandar trafego novo para este processo (CACE-13).
   */
  it('marca draining antes de fechar e so fecha a aplicacao depois do atraso', async () => {
    jest.useFakeTimers();
    const order: string[] = [];
    const state = createShutdownState();
    const application = {
      close: jest.fn(() => {
        order.push('application');
        return Promise.resolve();
      }),
    };
    const telemetry = {
      shutdown: jest.fn(() => {
        order.push('telemetry');
        return Promise.resolve();
      }),
    };
    const log = jest.fn((event: string) => {
      if (event === 'api.shutdown.draining') order.push('draining');
    });
    const controller = installGracefulShutdown(application, telemetry, {
      signalTarget: new FakeSignalTarget(),
      log,
      shutdownState: state,
      drainDelayMs: 2_000,
      timeoutMs: 30_000,
    });

    const shutdown = controller.shutdown('SIGTERM');
    await jest.advanceTimersByTimeAsync(0);

    expect(state.isDraining()).toBe(true);
    expect(log).toHaveBeenCalledWith('api.shutdown.draining', 'SIGTERM');
    expect(application.close).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(1_999);
    expect(application.close).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(1);
    await shutdown;

    expect(order).toEqual(['draining', 'application', 'telemetry']);
    expect(log).toHaveBeenCalledWith('api.shutdown.completed', 'SIGTERM');
  });

  /**
   * SIGINT e o Ctrl+C de quem desenvolve: nao ha balanceador a avisar, e a
   * espera de drenagem so tornaria cada `nest start` interrompido 3 s mais
   * lento. O bit de draining ainda e marcado (as sondas respondem 503), mas
   * a aplicacao fecha sem esperar o atraso.
   */
  it('SIGINT marca draining e fecha sem esperar o atraso de drenagem', async () => {
    jest.useFakeTimers();
    const state = createShutdownState();
    const application = { close: jest.fn(() => Promise.resolve()) };
    const telemetry = { shutdown: jest.fn(() => Promise.resolve()) };
    const controller = installGracefulShutdown(application, telemetry, {
      signalTarget: new FakeSignalTarget(),
      log: jest.fn(),
      shutdownState: state,
      drainDelayMs: 2_000,
      timeoutMs: 30_000,
    });

    const shutdown = controller.shutdown('SIGINT');
    await jest.advanceTimersByTimeAsync(0);

    expect(state.isDraining()).toBe(true);
    expect(application.close).toHaveBeenCalledTimes(1);
    await shutdown;
    expect(telemetry.shutdown).toHaveBeenCalledTimes(1);
  });

  /**
   * O DEFEITO (CACE-03): orcamento fixo de 30 s (20 s para `close()`) contra
   * `lockDuration` de 120 s. `worker.close()` do BullMQ espera o job ativo;
   * aos 20 s o estagio estourava e aos 30 s o processo fazia `exit(1)` com o
   * job no meio e o lock ainda valido — em TODO deploy com job em voo.
   */
  it('worker: um job em voo ate o lockDuration termina sem saida forcada', async () => {
    jest.useFakeTimers();
    const target = new FakeSignalTarget();
    const log = jest.fn();
    const telemetry = { shutdown: jest.fn().mockResolvedValue(undefined) };
    const close = deferred<void>();
    const controller = installGracefulShutdown(
      { close: jest.fn(() => close.promise) },
      telemetry,
      {
        signalTarget: target,
        log,
        component: 'worker',
        environment: WORKER_ENV,
        shutdownState: createShutdownState(),
      },
    );

    const shutdown = controller.shutdown('SIGTERM');
    // Drenagem + um job que leva 119,9 s: dentro do lock de 120 s.
    await jest.advanceTimersByTimeAsync(DEFAULT_DRAIN_DELAY_MS + 119_900);

    expect(target.exit).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalledWith('worker.shutdown.forced', 'SIGTERM');
    expect(telemetry.shutdown).not.toHaveBeenCalled();

    close.resolve();
    await jest.advanceTimersByTimeAsync(0);
    await shutdown;

    expect(telemetry.shutdown).toHaveBeenCalledTimes(1);
    expect(target.exit).not.toHaveBeenCalled();
    expect(target.exitCode).toBeUndefined();
    expect(log).toHaveBeenCalledWith('worker.shutdown.completed', 'SIGTERM');
  });

  it('worker: a etapa da aplicacao recebe pelo menos o lockDuration', () => {
    const timeoutMs = resolveGracefulShutdownTimeoutMs({
      component: 'worker',
      environment: WORKER_ENV,
    });
    const budget = planShutdownBudget({
      timeoutMs,
      drainDelayMs: DEFAULT_DRAIN_DELAY_MS,
    });

    expect(timeoutMs).toBe(
      DEFAULT_DRAIN_DELAY_MS +
        DEFAULT_BACKGROUND_JOBS_LOCK_DURATION_MS +
        TELEMETRY_FLUSH_RESERVE_MS,
    );
    expect(budget.applicationMs).toBeGreaterThanOrEqual(
      DEFAULT_BACKGROUND_JOBS_LOCK_DURATION_MS,
    );
    expect(
      budget.drainDelayMs + budget.applicationMs + budget.telemetryMs,
    ).toBe(timeoutMs);
  });

  it('worker: acompanha BACKGROUND_JOBS_LOCK_DURATION_MS quando o dono o eleva', () => {
    expect(
      resolveGracefulShutdownTimeoutMs({
        component: 'worker',
        environment: {
          ...WORKER_ENV,
          BACKGROUND_JOBS_LOCK_DURATION_MS: '180000',
        },
      }),
    ).toBe(DEFAULT_DRAIN_DELAY_MS + 180_000 + TELEMETRY_FLUSH_RESERVE_MS);
  });

  it('API e consumer Kafka (sem worker BullMQ) ficam no orcamento curto', () => {
    expect(
      resolveGracefulShutdownTimeoutMs({ component: 'api', environment: {} }),
    ).toBe(DEFAULT_API_GRACEFUL_SHUTDOWN_TIMEOUT_MS);
    expect(
      resolveGracefulShutdownTimeoutMs({
        component: 'worker',
        environment: {
          BACKGROUND_JOBS_MODE: 'off',
          BACKGROUND_JOBS_ROLE: 'worker',
          KAFKA_CONSUMER_ENABLED: 'true',
        },
      }),
    ).toBe(DEFAULT_API_GRACEFUL_SHUTDOWN_TIMEOUT_MS);
  });

  it('GRACEFUL_SHUTDOWN_TIMEOUT_MS explicito vence, e lixo cai no default', () => {
    expect(
      resolveGracefulShutdownTimeoutMs({
        component: 'worker',
        environment: { ...WORKER_ENV, GRACEFUL_SHUTDOWN_TIMEOUT_MS: '45000' },
      }),
    ).toBe(45_000);
    expect(
      resolveGracefulShutdownTimeoutMs({
        component: 'api',
        environment: { GRACEFUL_SHUTDOWN_TIMEOUT_MS: 'trinta' },
      }),
    ).toBe(DEFAULT_API_GRACEFUL_SHUTDOWN_TIMEOUT_MS);
    expect(
      resolveGracefulShutdownTimeoutMs({
        component: 'api',
        environment: { GRACEFUL_SHUTDOWN_TIMEOUT_MS: '99999999' },
      }),
    ).toBe(MAX_GRACEFUL_SHUTDOWN_TIMEOUT_MS);
  });

  it('o atraso de drenagem cabe dentro do watchdog global', async () => {
    jest.useFakeTimers();
    const target = new FakeSignalTarget();
    const log = jest.fn();
    const close = deferred<void>();
    const controller = installGracefulShutdown(
      { close: jest.fn(() => close.promise) },
      { shutdown: jest.fn().mockResolvedValue(undefined) },
      {
        signalTarget: target,
        log,
        shutdownState: createShutdownState(),
        drainDelayMs: 100,
        timeoutMs: 300,
      },
    );

    const shutdown = controller.shutdown('SIGTERM');
    const observed = expect(shutdown).rejects.toThrow(
      'Graceful shutdown failed',
    );
    await jest.advanceTimersByTimeAsync(300);
    await observed;

    expect(target.exit).toHaveBeenCalledWith(1);
    expect(log).toHaveBeenCalledWith('api.shutdown.forced', 'SIGTERM');
    close.resolve();
  });
});
