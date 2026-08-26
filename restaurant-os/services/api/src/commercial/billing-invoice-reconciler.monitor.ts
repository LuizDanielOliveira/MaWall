import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import { safeErrorDescriptor } from '../observability/safe-log';
import { SubscriptionLifecycleService } from './subscription-lifecycle.service';

/**
 * A SEGUNDA REDE EMBAIXO DA MENSALIDADE.
 *
 * Uma cobranca de assinatura que ESPERA o pagador chega ao razao por dois
 * caminhos independentes: o webhook (rapido, e depende de o provedor conseguir
 * entregar) e esta varredura (lenta, e nao depende de aviso nenhum). O desenho
 * aceita que UM dos dois falhe — e a razao de isto existir e que, no trilho do
 * Pix do salao, os dois estavam quebrados ao mesmo tempo e ninguem sabia.
 *
 * O indice `BillingInvoice_pendingChargeExpiresAt_idx` foi criado exatamente
 * para esta consulta, em julho, e ate hoje NENHUMA query o usava: a varredura
 * que ele existe para servir nunca foi escrita.
 *
 * O QUE ELA VARRE, e por que essa janela.
 *
 * Cobrancas em voo que estao PERTO de vencer ou ja venceram. Nao todas: uma
 * cobranca emitida ha dez minutos nao precisa ser reconsultada — o webhook tem
 * tempo de sobra, e perguntar por ela so gastaria rate-limit da conta. O valor
 * de uma varredura esta na CAUDA, que e onde o aviso se perdeu.
 *
 * O que ela NAO faz: emitir cobranca nova, avancar inadimplencia, ou decidir
 * "pago" por conta propria. Tudo isso mora em `convergePendingCharge`, que e o
 * mesmo caminho do webhook — dois caminhos separados divergiriam no primeiro
 * conserto.
 */

/** De hora em hora. O prazo de uma cobranca conta em horas ou dias. */
const DEFAULT_INTERVAL_MS = 3_600_000;

/**
 * Quanto ANTES do vencimento uma cobranca entra na varredura.
 *
 * Duas horas. Menos que isso e a varredura so olharia o que ja morreu, e o
 * cliente que pagou ficaria devendo ate expirar; muito mais e ela passaria a
 * reconsultar cobranca recem-emitida, gastando rate-limit da conta do MaWall
 * para perguntar algo que o webhook responde sozinho em segundos.
 */
const JANELA_ANTES_DO_VENCIMENTO_MS = 2 * 60 * 60 * 1_000;

/** Teto por passagem. A cauda drena em horas; nao ha pressa e ha rate-limit. */
const DEFAULT_BATCH = 50;

export type BillingReconcileReport = {
  scanned: number;
  settled: number;
  released: number;
  stillAwaiting: number;
  failures: number;
};

@Injectable()
export class BillingInvoiceReconcilerMonitor
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(BillingInvoiceReconcilerMonitor.name);
  private timer: ReturnType<typeof setTimeout> | null = null;
  private active = false;
  private running = false;
  private intervalMs = DEFAULT_INTERVAL_MS;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly lifecycle: SubscriptionLifecycleService,
  ) {}

  onModuleInit() {
    /*
     * A MESMA CHAVE DO RELOGIO DA REGUA, e nao uma propria.
     *
     * Um interruptor separado permitiria o estado em que a cobranca e emitida
     * e a convergencia esta desligada — cobrancas nascendo e nunca liquidando,
     * que e pior que nao cobrar. As duas metades do mesmo trilho ligam juntas.
     */
    if (
      this.config.get<string>('BILLING_LIFECYCLE_ENABLED', 'false') !== 'true'
    ) {
      this.logger.log('Reconciliador de mensalidade desabilitado (flag)');
      return;
    }
    const bruto = Number(
      this.config.get<number>(
        'BILLING_RECONCILE_INTERVAL_MS',
        DEFAULT_INTERVAL_MS,
      ),
    );
    this.intervalMs =
      Number.isFinite(bruto) && bruto >= 60_000
        ? Math.trunc(bruto)
        : DEFAULT_INTERVAL_MS;
    this.active = true;
    this.scheduleNext();
    this.logger.log(
      `Reconciliador de mensalidade ativo (intervalo=${this.intervalMs}ms)`,
    );
  }

  onModuleDestroy() {
    this.active = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  async tick(): Promise<BillingReconcileReport> {
    const vazio: BillingReconcileReport = {
      scanned: 0,
      settled: 0,
      released: 0,
      stillAwaiting: 0,
      failures: 0,
    };
    /*
     * REENTRANCIA: uma varredura que passou do intervalo nao ganha outra em
     * cima. `convergePendingCharge` e idempotente (a liquidacao dedupe por
     * `externalPaymentId`), entao a sobreposicao nao duplicaria pagamento — mas
     * duplicaria chamadas ao provedor, e o rate-limit e da conta do MaWall.
     */
    if (this.running) return vazio;
    this.running = true;
    try {
      const relatorio = await this.varrer();
      /*
       * SO REGISTRA PASSAGEM QUE FEZ ALGUMA COISA. Uma linha por hora dizendo
       * "zero" treina quem le a ignorar o log — e e nele que a primeira
       * cobranca resgatada pela segunda rede vai aparecer.
       */
      if (
        relatorio.settled > 0 ||
        relatorio.released > 0 ||
        relatorio.failures > 0
      ) {
        this.logger.log(
          JSON.stringify({ event: 'billing_reconcile_tick', ...relatorio }),
        );
      }
      return relatorio;
    } catch (error) {
      this.logger.error(
        JSON.stringify({
          event: 'billing_reconcile_tick_failed',
          ...safeErrorDescriptor(error),
        }),
      );
      return { ...vazio, failures: 1 };
    } finally {
      this.running = false;
    }
  }

  private async varrer(): Promise<BillingReconcileReport> {
    const relatorio: BillingReconcileReport = {
      scanned: 0,
      settled: 0,
      released: 0,
      stillAwaiting: 0,
      failures: 0,
    };
    const limite = new Date(Date.now() + JANELA_ANTES_DO_VENCIMENTO_MS);

    /*
     * UMA CONSULTA POR TENANT, e nao uma varredura que atravessa todos.
     *
     * A forma obvia seria um unico `findMany` sobre `BillingInvoice` sem
     * tenant. Ela funciona, e e exatamente o que `TENANT_GUARD_MODE=enforce`
     * existe para impedir: uma leitura de modelo tenant-scoped sem dono. O
     * gate de escopo reprova arquivo novo com query assim, e ele esta certo —
     * o dia em que essa consulta ganhar um `select` a mais, ela devolve dado
     * de um cliente para o contexto de outro.
     *
     * Enumerar os tenants primeiro custa N consultas em vez de uma. E o preco
     * de cada consulta carregar o dono, que e o que o enforce cobra e o que
     * torna esta varredura auditavel linha a linha.
     */
    const tenants = await this.prisma.tenant.findMany({
      select: { id: true },
      orderBy: { id: 'asc' },
    });

    const emVoo: Array<{ pendingChargeId: string | null }> = [];
    for (const tenant of tenants) {
      if (emVoo.length >= DEFAULT_BATCH) break;
      const doTenant = await this.prisma.billingInvoice.findMany({
        where: {
          tenantId: tenant.id,
          status: 'OPEN',
          pendingChargeId: { not: null },
          pendingChargeExpiresAt: { lte: limite },
        },
        select: { pendingChargeId: true },
        /*
         * Mais antigas primeiro: sao as que ha mais tempo estao sem desfecho,
         * e portanto as que mais provavelmente perderam o aviso.
         */
        orderBy: { pendingChargeExpiresAt: 'asc' },
        take: DEFAULT_BATCH - emVoo.length,
      });
      emVoo.push(...doTenant);
    }
    relatorio.scanned = emVoo.length;

    for (const fatura of emVoo) {
      if (!fatura.pendingChargeId) continue;
      /*
       * UMA COBRANCA QUE FALHA NAO PARA AS OUTRAS. Sem este `try`, um unico
       * provedor recusando uma consulta deixaria toda a cauda depois dela sem
       * reconciliacao — e em silencio, porque o log falaria de uma so.
       */
      try {
        const desfecho = await this.lifecycle.convergePendingCharge(
          fatura.pendingChargeId,
        );
        if (desfecho === 'SETTLED') relatorio.settled += 1;
        else if (desfecho === 'RELEASED') relatorio.released += 1;
        else relatorio.stillAwaiting += 1;
      } catch (error) {
        relatorio.failures += 1;
        this.logger.warn(
          JSON.stringify({
            event: 'billing_reconcile_charge_failed',
            ...safeErrorDescriptor(error),
          }),
        );
      }
    }
    return relatorio;
  }

  private scheduleNext() {
    if (!this.active) return;
    this.timer = setTimeout(() => {
      void this.tick().finally(() => this.scheduleNext());
    }, this.intervalMs);
    // `unref` para o timer nao segurar o processo no encerramento.
    this.timer.unref?.();
  }
}
