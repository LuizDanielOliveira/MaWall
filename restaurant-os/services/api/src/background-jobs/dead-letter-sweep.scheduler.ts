import {
  Injectable,
  Logger,
  Optional,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  TenantContextService,
  type SystemScopeRequest,
} from '../database/tenant-context.service';
import { safeErrorDescriptor } from '../observability/safe-log';
import { BackgroundJobsService } from './background-jobs.service';
import type { DeadLetterSweepReport } from './dead-letter-sweep';

export const DEAD_LETTER_SWEEP_DEFAULT_INTERVAL_MS = 60_000;
export const DEAD_LETTER_SWEEP_MIN_INTERVAL_MS = 10_000;
export const DEAD_LETTER_SWEEP_MAX_INTERVAL_MS = 60 * 60_000;

/**
 * TEN-01 — a faxina roda FORA de requisicao HTTP, e com o tenant guard em
 * `enforce` (o modo de producao) nenhuma escrita anda sem escopo declarado. O
 * diario duravel de resolucao e a auditoria por grupo sao tenant-scoped: sem
 * este escopo, CADA grupo falharia e a passada terminaria com zero removidos
 * — foi exatamente o que a campanha operada mediu em producao em 24/08/2026
 * (71.347 varridos, 71.347 recusados).
 *
 * Nome PROPRIO, e nao o da campanha: quem le a auditoria as tres da manha
 * precisa distinguir "um humano rodou o comando" de "o relogio passou".
 */
export const DEAD_LETTER_SWEEP_SYSTEM_SCOPE = {
  name: 'dead-letter-sweep',
  owner: 'DeadLetterSweepScheduler.tick',
  reason:
    'Faxina periodica da fila de mortos: descarte de tique expirado de tarefa auto-superavel, com diario duravel e auditoria por grupo',
} as const satisfies SystemScopeRequest;

/**
 * O RELOGIO da faxina.
 *
 * Ele nao sabe o que e descartavel — isso mora no classificador e na
 * fronteira. A responsabilidade daqui e estreita de proposito: chamar a
 * passada num intervalo, sem sobreposicao, dentro do escopo nomeado, e nunca
 * deixar um erro de infraestrutura derrubar o processo.
 *
 * Por que um temporizador proprio e nao mais um job da fila: a faxina LIMPA a
 * fila de mortos, e um job que depende da mesma fila para ser agendado seria a
 * primeira coisa a parar quando a fila estivesse doente — que e justamente
 * quando ela precisa rodar.
 */
@Injectable()
export class DeadLetterSweepScheduler
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(DeadLetterSweepScheduler.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private inFlight: Promise<void> | null = null;
  private stopped = false;

  constructor(
    private readonly config: ConfigService,
    private readonly backgroundJobs: BackgroundJobsService,
    @Optional()
    private readonly tenantContext: TenantContextService = new TenantContextService(),
  ) {}

  onApplicationBootstrap(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.request(), this.intervalMs());
    this.timer.unref?.();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.inFlight) await Promise.allSettled([this.inFlight]);
  }

  /** Uma passada por vez neste processo; o fence cuida da frota. */
  private request(): void {
    if (this.stopped || this.inFlight) return;
    const run = this.tick()
      .then(() => undefined)
      .catch((error: unknown) => {
        this.logger.error(
          JSON.stringify({
            event: 'background_job_dead_letter_sweep_failed',
            ...safeErrorDescriptor(error),
          }),
        );
      })
      .finally(() => {
        if (this.inFlight === run) this.inFlight = null;
      });
    this.inFlight = run;
  }

  tick(): Promise<DeadLetterSweepReport> {
    return this.tenantContext.runWithSystemScope(
      { ...DEAD_LETTER_SWEEP_SYSTEM_SCOPE, subject: 'tick' },
      () => this.backgroundJobs.sweepExpiredDeadLetters(),
    );
  }

  private intervalMs(): number {
    const raw = Number(
      this.config.get<string | number>(
        'DEAD_LETTER_SWEEP_INTERVAL_MS',
        DEAD_LETTER_SWEEP_DEFAULT_INTERVAL_MS,
      ),
    );
    if (!Number.isFinite(raw)) return DEAD_LETTER_SWEEP_DEFAULT_INTERVAL_MS;
    return Math.min(
      DEAD_LETTER_SWEEP_MAX_INTERVAL_MS,
      Math.max(DEAD_LETTER_SWEEP_MIN_INTERVAL_MS, Math.trunc(raw)),
    );
  }
}
