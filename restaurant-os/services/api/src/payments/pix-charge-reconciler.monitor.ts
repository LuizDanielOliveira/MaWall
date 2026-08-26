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
 * O QUE ESTE COMENTARIO DIZIA, E POR QUE DEIXOU DE SER VERDADE.
 *
 * Ele afirmava "DEFAULT-OFF em duas camadas: exige
 * PIX_CHARGE_RECONCILER_ENABLED=true explicito E, mesmo ligado, o servico e
 * no-op sem PAGSEGURO_TOKEN". As duas metades envelheceram, e cada uma de um
 * jeito perigoso:
 *
 *  - a flag tem default `true` (`shouldRunPixChargeReconciler`), entao a
 *    varredura sobe sozinha. Quem lesse "default-off" e quisesse liga-la
 *    procuraria uma variavel que ja estava ligada;
 *  - o no-op nunca morou aqui: ele e a lista de trilhos vivos em
 *    `reconcileStuckCharges`, e desde a entrada do Mercado Pago cada trilho
 *    decide por si. Uma instalacao que so usa Mercado Pago — Pix, cartao ou
 *    maquininha — tem varredura. Enquanto este texto dizia o contrario, ele
 *    convidava a proxima pessoa a concluir que nao havia rede embaixo dessas
 *    cobrancas e a construir uma segunda, em paralelo.
 *
 * Comentario errado sobre caminho de dinheiro nao e ruido: e uma afirmacao que
 * alguem vai usar para decidir. O que vale hoje: a varredura roda por padrao, e
 * o que ela alcanca depende de haver caminho AUTORITATIVO para cada trilho —
 * nunca de uma credencial especifica estar configurada.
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
