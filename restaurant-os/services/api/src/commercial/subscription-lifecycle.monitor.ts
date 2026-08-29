import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { safeErrorDescriptor } from '../observability/safe-log';
import { SubscriptionLifecycleService } from './subscription-lifecycle.service';

/** Uma vez por hora. A regua conta em DIAS; minutos nao mudam nenhum degrau. */
const DEFAULT_INTERVAL_MS = 3_600_000;

/**
 * O RELOGIO DA REGUA — que ate 25/08/2026 nao existia.
 *
 * `SubscriptionLifecycleService.tick()` estava ORFAO: nenhum scheduler o
 * chamava, e o servico so aparecia em specs e no modulo. Isso significava que a
 * regua inteira — abrir ciclo, cobrar, retentar, limitar, agendar suspensao,
 * suspender, cancelar — era codigo correto que nunca acontecia. Medido em
 * producao no mesmo dia: 15 assinaturas, ZERO faturas, ZERO pagamentos. Nunca
 * se cobrou ninguem, com provedor nenhum.
 *
 * POR QUE E SEGURO LIGAR ISTO ANTES DE EXISTIR PROVEDOR REAL: o tick e travado
 * por DUAS chaves em serie — `BILLING_LIFECYCLE_ENABLED=true` E
 * `chargeProvider.enabled`. Com o provider `disabled` (o padrao) ele devolve o
 * relatorio vazio na primeira linha, sem tocar em banco. O relogio fica inerte
 * ate alguem virar as duas, e virar as duas e uma decisao deliberada.
 *
 * POR QUE NAO HA TRAVA DE LIDER, embora isto mova dinheiro: `LeaderLockService`
 * embrulha o trabalho numa transacao, e o tick abre as PROPRIAS transacoes, uma
 * por assinatura — aninhar quebraria. E a serializacao certa ja existe la
 * dentro, em `lockCommercialTenant`, que e por TENANT: dois pods processando
 * tenants diferentes ao mesmo tempo e paralelismo util, nao corrida. O tick
 * declara e prova ser idempotente sob concorrencia ("no maximo UMA cobranca por
 * fatura+tentativa"), e uma trava global trocaria essa granularidade fina por
 * uma grossa sem ganhar nada.
 */
@Injectable()
export class SubscriptionLifecycleMonitor
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(SubscriptionLifecycleMonitor.name);
  private timer: ReturnType<typeof setTimeout> | null = null;
  private active = false;
  private running = false;
  private intervalMs = DEFAULT_INTERVAL_MS;

  constructor(
    private readonly config: ConfigService,
    private readonly lifecycle: SubscriptionLifecycleService,
  ) {}

  onModuleInit() {
    if (
      this.config.get<string>('BILLING_LIFECYCLE_ENABLED', 'false') !== 'true'
    ) {
      this.logger.log('Relogio da regua de inadimplencia desabilitado (flag)');
      return;
    }
    this.intervalMs = Number(
      this.config.get<number>(
        'BILLING_LIFECYCLE_TICK_INTERVAL_MS',
        DEFAULT_INTERVAL_MS,
      ),
    );
    this.active = true;
    this.scheduleNext();
    this.logger.log(
      `Relogio da regua de inadimplencia ativo (intervalo=${this.intervalMs}ms)`,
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
    /*
     * REENTRANCIA: um ciclo que demorou mais que o intervalo nao pode ganhar um
     * segundo em cima. O tick e idempotente, entao a sobreposicao nao duplicaria
     * dinheiro — mas duplicaria carga de banco exatamente no momento em que ele
     * ja esta lento, que e como uma lentidao vira uma queda.
     */
    if (this.running) return;
    this.running = true;
    try {
      const report = await this.lifecycle.tick();
      /*
       * SO REGISTRA CICLO QUE FEZ ALGUMA COISA. Uma linha por hora dizendo
       * "zero, zero, zero" treina quem le a ignorar o log — e e nele que a
       * primeira suspensao de verdade vai aparecer.
       */
      const mexeu =
        report.cancelled +
          report.cyclesOpened +
          report.chargesSucceeded +
          /*
           * `chargesAwaiting` entrou em 26/08/2026, junto do provider real.
           *
           * Ele existia no relatorio desde que Pix e boleto ganharam o terceiro
           * desfecho, e nao estava nesta soma. O efeito: um ciclo que emitiu
           * QR para todos os assinantes de Pix — que e o desfecho NORMAL de uma
           * assinatura por Pix, nao a excecao — passava sem uma linha de log.
           * O relogio parecia nao ter feito nada exatamente nas noites em que
           * ele fez o que se espera dele.
           */
          report.chargesAwaiting +
          report.chargesFailed +
          report.limited +
          report.suspensionScheduled +
          report.suspended >
        0;
      if (mexeu) {
        this.logger.log(
          JSON.stringify({ event: 'billing_lifecycle_tick', ...report }),
        );
      }
    } catch (error) {
      this.logger.error(
        JSON.stringify({
          event: 'billing_lifecycle_tick_failed',
          ...safeErrorDescriptor(error),
        }),
      );
    } finally {
      this.running = false;
    }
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
