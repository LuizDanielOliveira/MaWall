import type { TelemetryHandle } from './telemetry';
import { resolveBuildIdentity } from '../config/build-identity';
import { processShutdownState, type ShutdownState } from './shutdown-state';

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
type ShutdownComponent = 'api' | 'worker';

/**
 * ORCAMENTOS DE ENCERRAMENTO, E POR QUE CADA NUMERO.
 *
 * `DEFAULT_API_GRACEFUL_SHUTDOWN_TIMEOUT_MS` (30 s): a API nao roda worker
 * BullMQ; o que ela tem em voo sao requisicoes HTTP e o flush de telemetria.
 * Cabe com folga nos 45 s de `drainingSeconds` do manifesto da API.
 *
 * `DEFAULT_BACKGROUND_JOBS_LOCK_DURATION_MS` (120 s): ESPELHO do default de
 * `BACKGROUND_JOBS_LOCK_DURATION_MS` em env.schema.ts, que e o `lockDuration`
 * passado ao Worker do BullMQ. O contrato de deploy
 * (scripts/check-deploy-contract.mjs) reprova se os dois divergirem.
 *
 * O DEFEITO (CACE-03, medido em 02/09/2026): o worker recebia o MESMO
 * orcamento da API — 30 s no total, 20 s para `application.close()`.
 * `worker.close()` do BullMQ espera o job ativo terminar, e o job tem
 * legitimamente ate `lockDuration` (120 s). Um deploy durante uma consolidacao
 * de 25 s matava o processo aos 30 s com `exit(1)`, lock ainda valido: o
 * BullMQ so recuperava o job quando o lock expirava e, com `maxStalledCount:
 * 1`, uma segunda interrupcao o mandava para a DLQ. A Railway ainda contava a
 * saida com codigo 1 contra `restartPolicyMaxRetries`. E os manifestos ja
 * concediam 60-90 s de draining que o processo nunca usava.
 *
 * Por isso o orcamento do worker e DERIVADO, nao fixo: drenagem + lock +
 * reserva de flush. A etapa de `close()` fica com exatamente o lock e o
 * watchdog global so dispara depois dela. `drainingSeconds` dos manifestos
 * dos workers e >= esse total mais margem para o SIGKILL — o contrato de
 * deploy fixa a relacao nos dois sentidos.
 *
 * `DEFAULT_DRAIN_DELAY_MS` (3 s): janela em que a readiness ja responde 503
 * `draining` e o socket AINDA esta aberto. E o tempo para o balanceador
 * observar a recusa e parar de rotear trafego novo (CACE-13). Conta dentro
 * do orcamento total, nunca fora dele. So o SIGTERM a espera; SIGINT
 * (interativo) marca draining e fecha em seguida.
 */
export const DEFAULT_API_GRACEFUL_SHUTDOWN_TIMEOUT_MS = 30_000;
export const DEFAULT_BACKGROUND_JOBS_LOCK_DURATION_MS = 120_000;
export const TELEMETRY_FLUSH_RESERVE_MS = 10_000;
export const DEFAULT_DRAIN_DELAY_MS = 3_000;
/** Teto de `BACKGROUND_JOBS_LOCK_DURATION_MS` em env.schema.ts (15 min). */
const MAX_BACKGROUND_JOBS_LOCK_DURATION_MS = 15 * 60_000;
const MIN_GRACEFUL_SHUTDOWN_TIMEOUT_MS = 100;
/** Um lock no teto do schema ainda recebe drenagem e flush inteiros. */
export const MAX_GRACEFUL_SHUTDOWN_TIMEOUT_MS =
  DEFAULT_DRAIN_DELAY_MS +
  MAX_BACKGROUND_JOBS_LOCK_DURATION_MS +
  TELEMETRY_FLUSH_RESERVE_MS;
const MAX_DRAIN_DELAY_MS = 30_000;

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

/**
 * Orcamento total do processo, a partir do ambiente CRU (o entrypoint roda
 * antes do Nest validar o env). `GRACEFUL_SHUTDOWN_TIMEOUT_MS` explicito
 * vence; senao o worker BullMQ deriva do lock e todo o resto (API, consumer
 * Kafka com jobs `off`) fica no orcamento curto.
 */
export function resolveGracefulShutdownTimeoutMs(input: {
  component: ShutdownComponent;
  environment: NodeJS.ProcessEnv;
}): number {
  const explicit = parseMilliseconds(
    input.environment.GRACEFUL_SHUTDOWN_TIMEOUT_MS,
  );
  if (explicit !== null) return normalizeShutdownTimeout(explicit);
  if (input.component === 'worker' && runsBullMqWorker(input.environment)) {
    const lockDurationMs =
      parseMilliseconds(input.environment.BACKGROUND_JOBS_LOCK_DURATION_MS) ??
      DEFAULT_BACKGROUND_JOBS_LOCK_DURATION_MS;
    return normalizeShutdownTimeout(
      DEFAULT_DRAIN_DELAY_MS + lockDurationMs + TELEMETRY_FLUSH_RESERVE_MS,
    );
  }
  return DEFAULT_API_GRACEFUL_SHUTDOWN_TIMEOUT_MS;
}

/**
 * Reparte o orcamento total em tres etapas sequenciais. A soma e SEMPRE o
 * total: a drenagem e a reserva de flush saem de dentro dele, e o que sobra
 * e o tempo que `application.close()` tem para esperar o trabalho em voo.
 */
export function planShutdownBudget(input: {
  timeoutMs: number;
  drainDelayMs: number;
}): { drainDelayMs: number; applicationMs: number; telemetryMs: number } {
  const timeoutMs = normalizeShutdownTimeout(input.timeoutMs);
  // A drenagem nunca engole o orcamento inteiro: sobra ao menos 1 ms por etapa.
  const drainDelayMs = Math.min(
    normalizeDrainDelay(input.drainDelayMs),
    Math.max(0, timeoutMs - 2),
  );
  const telemetryMs = Math.max(
    1,
    Math.min(TELEMETRY_FLUSH_RESERVE_MS, Math.floor(timeoutMs / 3)),
  );
  const applicationMs = Math.max(1, timeoutMs - drainDelayMs - telemetryMs);
  return { drainDelayMs, applicationMs, telemetryMs };
}

export function installGracefulShutdown(
  application: ClosableApplication,
  telemetry: Pick<TelemetryHandle, 'shutdown'>,
  options: {
    component?: ShutdownComponent;
    signalTarget?: SignalTarget;
    log?: ShutdownLog;
    timeoutMs?: number;
    /** Ambiente cru usado para derivar `timeoutMs` quando ele nao e passado. */
    environment?: NodeJS.ProcessEnv;
    drainDelayMs?: number;
    shutdownState?: ShutdownState;
  } = {},
): GracefulShutdownController {
  const signalTarget = options.signalTarget ?? process;
  const log = options.log ?? defaultLog;
  const component = options.component ?? 'api';
  const shutdownState = options.shutdownState ?? processShutdownState;
  const timeoutMs =
    options.timeoutMs !== undefined
      ? normalizeShutdownTimeout(options.timeoutMs)
      : resolveGracefulShutdownTimeoutMs({
          component,
          environment: options.environment ?? process.env,
        });
  const budget = planShutdownBudget({
    timeoutMs,
    drainDelayMs: options.drainDelayMs ?? DEFAULT_DRAIN_DELAY_MS,
  });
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
      let stageTimedOut = false;
      let failed = false;
      // Armado ANTES da drenagem: o watchdog global cobre as tres etapas.
      const forceExitTimer = setTimeout(() => {
        signalTarget.exitCode = 1;
        log(`${component}.shutdown.forced`, signal);
        signalTarget.exit?.(1);
      }, timeoutMs);

      try {
        // 1. DRAINING: a readiness passa a responder 503 com o socket ainda
        //    aberto. As requisicoes em voo terminam; as novas sao recusadas
        //    de forma explicita, nao por connection reset.
        shutdownState.beginDraining();
        log(`${component}.shutdown.draining`, signal);
        // So o SIGTERM espera: e o sinal da plataforma (Railway, docker
        // stop), e a espera existe para o balanceador ver o 503. SIGINT e o
        // Ctrl+C de quem desenvolve — nao ha balanceador a avisar, e 3 s a
        // mais em cada `nest start` interrompido so ensinam a matar com -9.
        if (budget.drainDelayMs > 0 && signal === 'SIGTERM') {
          await sleep(budget.drainDelayMs);
        }

        // 2. A aplicacao fecha com o tempo que o trabalho em voo tem direito.
        const applicationResult = await settleShutdownStage(
          Promise.resolve().then(() => application.close()),
          budget.applicationMs,
        );
        failed ||= applicationResult.failed;
        stageTimedOut ||= applicationResult.timedOut;

        // 3. Flush de telemetria com a reserva.
        const telemetryResult = await settleShutdownStage(
          Promise.resolve().then(() => telemetry.shutdown()),
          budget.telemetryMs,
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function runsBullMqWorker(environment: NodeJS.ProcessEnv): boolean {
  return (
    environment.BACKGROUND_JOBS_MODE === 'queue' &&
    (environment.BACKGROUND_JOBS_ROLE === 'worker' ||
      environment.BACKGROUND_JOBS_ROLE === 'all')
  );
}

function parseMilliseconds(value: string | undefined): number | null {
  const text = value?.trim() ?? '';
  if (!/^\d{1,9}$/.test(text)) return null;
  return Number(text);
}

function normalizeShutdownTimeout(value: number | undefined) {
  if (value === undefined || !Number.isFinite(value)) {
    return DEFAULT_API_GRACEFUL_SHUTDOWN_TIMEOUT_MS;
  }
  return Math.min(
    Math.max(Math.trunc(value), MIN_GRACEFUL_SHUTDOWN_TIMEOUT_MS),
    MAX_GRACEFUL_SHUTDOWN_TIMEOUT_MS,
  );
}

function normalizeDrainDelay(value: number) {
  if (!Number.isFinite(value)) return DEFAULT_DRAIN_DELAY_MS;
  return Math.min(Math.max(Math.trunc(value), 0), MAX_DRAIN_DELAY_MS);
}
