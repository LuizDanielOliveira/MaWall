import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BillsModule } from '../bills/bills.module';
import { PagSeguroWebhookAuthenticityPolicy } from './pagseguro-webhook-authenticity';
import { PagSeguroWebhookController } from './pagseguro-webhook.controller';
import { PagSeguroClient } from './pagseguro.client';
import { PaymentChargesService } from './payment-charges.service';
import { PaymentsController } from './payments.controller';
import { PixChargeReconcilerMonitor } from './pix-charge-reconciler.monitor';
import { RefundIntentService } from './refund-intent.service';

/** M3 — Pix integrado (PagSeguro): jornal de cobranças + settle exactly-once. */
@Module({
  imports: [AuthModule, BillsModule],
  controllers: [PaymentsController, PagSeguroWebhookController],
  providers: [
    PagSeguroClient,
    PagSeguroWebhookAuthenticityPolicy,
    PaymentChargesService,
    RefundIntentService,
    PixChargeReconcilerMonitor,
  ],
  exports: [PaymentChargesService, RefundIntentService],
})
export class PaymentsModule {}
