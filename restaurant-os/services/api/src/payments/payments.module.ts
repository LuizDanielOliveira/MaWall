import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BillsModule } from '../bills/bills.module';
import { PagSeguroWebhookController } from './pagseguro-webhook.controller';
import { PagSeguroClient } from './pagseguro.client';
import { PaymentChargesService } from './payment-charges.service';
import { PaymentsController } from './payments.controller';

/** M3 — Pix integrado (PagSeguro): jornal de cobranças + settle exactly-once. */
@Module({
  imports: [AuthModule, BillsModule],
  controllers: [PaymentsController, PagSeguroWebhookController],
  providers: [PagSeguroClient, PaymentChargesService],
  exports: [PaymentChargesService],
})
export class PaymentsModule {}
