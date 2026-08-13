import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { shouldRunPixChargeReconciler } from '../config/runtime-flags';
import { safeErrorDescriptor } from '../observability/safe-log';
import { PaymentChargesService } from './payment-charges.service';
import { RefundIntentService } from './refund-intent.service';

const DEFAULT_INTERVAL_MS = 60_000;

/**
 * Varredura periodica de stuck-paid (mesmo padrao do DeadlineMonitor: timer
 * sem sobreposicao, unref, reentrancia protegida). DEFAULT-OFF em duas
 * camadas: exige PIX_CHARGE_RECONCILER_ENABLED=true explicito E, mesmo
 * ligado, o servico e no-op sem PAGSEGURO_TOKEN — nunca ha rede por acidente.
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
      this.running = false;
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
