import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { shouldRunPixChargeReconciler } from '../config/runtime-flags';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { safeErrorDescriptor } from '../observability/safe-log';
import { PaymentChargesService } from './payment-charges.service';
import { recordPublicPixExposure } from './public-pix-exposure';
import { RefundIntentService } from './refund-intent.service';

const DEFAULT_INTERVAL_MS = 60_000;

/**
 * Varredura periodica de stuck-paid (mesmo padrao do DeadlineMonitor: timer sem
 * sobreposicao, unref, reentrancia protegida).
 *
 * ESTE MONITOR E O ARNES DE DESENVOLVIMENTO, NAO O CONSUMIDOR DE PRODUCAO.
 *
 * Uma versao anterior deste comentario dizia que a varredura "roda por
 * padrao". Era mentira duas vezes, e a segunda era a cara:
 *
 *  - a flag exige opt-in TEXTUAL (`shouldRunPixChargeReconciler` so aceita
 *    `PIX_CHARGE_RECONCILER_ENABLED=true`; o default do schema e `false`);
 *  - mesmo ligada, a flag passa por `legacyTimers` — que exige modo `inline`
 *    e `NODE_ENV` fora de producao. Em producao o modo real e `queue`, entao
 *    ESTE TIMER NUNCA DISPARA LA, com qualquer combinacao de variaveis. A
 *    auditoria de 27/08/2026 mediu o efeito: `RefundIntentService.processDue`
 *    nao tinha NENHUM chamador vivo em producao — estorno automatico de Pix
 *    publico nunca executava e os intents acumulavam.
 *
 * QUEM FAZ ESTE TRABALHO EM PRODUCAO sao dois jobs de fila:
 *
 *  - `payment.reconcile` (BackgroundJobProcessor): as DUAS tarefas deste tick
 *    — `reconcileStuckCharges({scope:'SYSTEM_SWEEP'})` e `processDue` — a
 *    cada 5 min, ligado por padrao (`PAYMENT_RECONCILE_ENABLED=auto`);
 *  - `public-order.expire`: a segunda chance especifica do link publico
 *    (reconsulta de cobranca presa dos DOIS trilhos, liberacao de ticket pago
 *    retido, expiracao).
 *
 * O que continua verdadeiro sobre o alcance: o que a varredura alcanca depende
 * de haver caminho AUTORITATIVO para cada trilho (`reconcileStuckCharges`
 * decide por trilho vivo) — nunca de uma credencial especifica global.
 *
 * O `measureExposure` (medidor de exposicao do Pix publico) ainda mora SO
 * aqui, entao a serie `restaurant_os_public_pix_exposure_*` so anda em
 * processo com o monitor ligado (dev/inline). O proprio
 * `measured_at_seconds` da metrica denuncia medidor parado.
 */
@Injectable()
export class PixChargeReconcilerMonitor
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(PixChargeReconcilerMonitor.name);
  private timer: ReturnType<typeof setTimeout> | null = null;
  private active = false;
  private running = false;
  private intervalMs = DEFAULT_INTERVAL_MS;

  constructor(
    private readonly configService: ConfigService,
    private readonly charges: PaymentChargesService,
    @Optional()
    private readonly refunds?: RefundIntentService,
    /*
     * OPCIONAIS E POR ULTIMO, pela regra que ja vale nos outros construtores
     * deste repositorio: specs montam por POSICAO, e dependencia nova no meio
     * desloca em silencio todas as seguintes. Ausentes, `measureExposure` e um
     * no-op — o medidor nunca pode ser motivo de a reconciliacao nao subir.
     */
    @Optional() private readonly prisma?: PrismaService,
    @Optional() private readonly tenantContext?: TenantContextService,
  ) {}

  onModuleInit() {
    if (!shouldRunPixChargeReconciler(this.configService)) {
      this.logger.log('Reconciliador de cobrancas Pix desabilitado (flag)');
      return;
    }
    this.intervalMs = this.configService.get<number>(
      'PIX_CHARGE_RECONCILER_INTERVAL_MS',
      DEFAULT_INTERVAL_MS,
    );
    this.active = true;
    this.scheduleNext();
    this.logger.log(
      `Reconciliador de cobrancas Pix ativo (intervalo=${this.intervalMs}ms)`,
    );
  }

  onModuleDestroy() {
    this.active = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const summary = await this.charges.reconcileStuckCharges({
        scope: 'SYSTEM_SWEEP',
      });
      if (summary.scanned > 0) {
        this.logger.log(
          JSON.stringify({ event: 'pix_charge_reconcile', ...summary }),
        );
      }
    } catch (error) {
      this.logger.error(
        JSON.stringify({
          event: 'pix_charge_reconcile_failed',
          ...safeErrorDescriptor(error),
        }),
      );
    }
    try {
      const refunds = await this.refunds?.processDue(10);
      if (refunds?.claimed) {
        this.logger.log(
          JSON.stringify({ event: 'payment_refund_process', ...refunds }),
        );
      }
    } catch (error) {
      this.logger.error(
        JSON.stringify({
          event: 'payment_refund_process_failed',
          ...safeErrorDescriptor(error),
        }),
      );
    } finally {
      // NO `finally`, e nao depois do `catch`: a medicao tem de acontecer em
      // TODO ciclo, inclusive nos que a varredura ou o estorno falharam. E
      // justamente no ciclo ruim que saber quantas filiais estao expostas
      // importa mais.
      await this.measureExposure();
      this.running = false;
    }
  }

  /**
   * QUANTAS FILIAIS PODEM RECEBER PIX DE UM CLIENTE ANONIMO AGORA.
   *
   * Mora neste monitor por oportunismo honesto: ele ja tem timer sem
   * sobreposicao, ja e default-off, e ja e o lugar onde o dinheiro do Pix e
   * observado. Criar um segundo timer para uma contagem de uma linha seria
   * infraestrutura sem beneficio.
   *
   * Roda DEPOIS da varredura e do estorno, e num `try` proprio: um medidor que
   * derrubasse a reconciliacao seria a observabilidade quebrando a coisa
   * observada. Falha aqui deixa a serie velha, e o proprio
   * `measured_at_seconds` denuncia isso.
   *
   * `groupBy` por `tenantId` em vez de `count`: a pergunta e da plataforma, mas
   * a resposta util tem duas dimensoes (quantas filiais, em quantas contas) e
   * uma conta com tres filiais abertas nao e o mesmo risco que tres contas com
   * uma cada.
   */
  private async measureExposure(): Promise<void> {
    if (!this.prisma || !this.tenantContext) return;
    try {
      const grupos = await this.tenantContext.runWithSystemScope(
        {
          name: 'public-pix-exposure-gauge',
          owner: 'PixChargeReconcilerMonitor.measureExposure',
          reason:
            'Contar filiais capazes de cobrar Pix de cliente anonimo, em toda a plataforma',
        },
        () =>
          this.prisma!.branchSettings.groupBy({
            by: ['tenantId'],
            where: { publicOrderOnlinePixMode: { not: 'DISABLED' } },
            _count: { _all: true },
          }),
      );
      const branches = grupos.reduce(
        (total, grupo) => total + grupo._count._all,
        0,
      );
      recordPublicPixExposure({
        branches,
        tenants: grupos.length,
        measuredAtMs: Date.now(),
      });
    } catch (error) {
      this.logger.error(
        JSON.stringify({
          event: 'public_pix_exposure_measure_failed',
          ...safeErrorDescriptor(error),
        }),
      );
    }
  }

  private scheduleNext(): void {
    if (!this.active) return;
    this.timer = setTimeout(() => {
      void this.tick().finally(() => this.scheduleNext());
    }, this.intervalMs);
    this.timer.unref?.();
  }
}
