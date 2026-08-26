import { Module } from '@nestjs/common';
import { HttpTransportModule } from '../integrations/http-transport.module';
import { ConfigService } from '@nestjs/config';
import { SuperAdminGuard } from '../auth/guards/super-admin.guard';
import { CommercialController } from './commercial.controller';
import { BillingPlatformController } from './billing-platform.controller';
import { BillingService } from './billing.service';
import {
  BILLING_CHARGE_PROVIDER,
  DisabledBillingChargeProvider,
  selectBillingChargeProvider,
} from './billing-charge.port';
import { BILLING_CLOCK, SystemBillingClock } from './billing-clock';
import {
  CommercialPlansPlatformController,
  CommercialPlatformController,
} from './commercial-platform.controller';
import { CommercialAdminService } from './commercial-admin.service';
import { CommercialProvisioningService } from './commercial-provisioning.service';
import { EntitlementsService } from './entitlements.service';
import { FakeBillingChargeProvider } from './fake-billing-charge.provider';
import { MercadoPagoBillingChargeProvider } from './mercadopago-billing-charge.provider';
import { MercadoPagoBillingWebhookController } from './mercadopago-billing-webhook.controller';
import { BillingInvoiceReconcilerMonitor } from './billing-invoice-reconciler.monitor';
import { SubscriptionLifecycleMonitor } from './subscription-lifecycle.monitor';
import { SubscriptionLifecycleService } from './subscription-lifecycle.service';
import { UsageReservationsService } from './usage-reservations.service';
import { ResourceCapacityService } from './resource-capacity.service';

/**
 * Lifecycle de cobranca SaaS (BILL-SAAS-001) — DEFAULT-OFF.
 *
 * Com os defaults (BILLING_LIFECYCLE_ENABLED=false,
 * BILLING_CHARGE_PROVIDER=disabled) o tick do SubscriptionLifecycleService e
 * um no-op declarado e nenhuma cobranca automatica existe. O provider real
 * entra atras da porta quando BLK-BILLING-001 (decisao do dono) destravar.
 * Nenhum scheduler chama o tick ainda — ligar o relogio em producao e uma
 * decisao explicita, nunca efeito colateral de deploy.
 */
@Module({
  /*
   * `HttpTransportModule` entrou em 26/08/2026 junto do adapter do Mercado
   * Pago, que injeta INTEGRATION_HTTP_TRANSPORT. Este modulo nao tinha ARRAY
   * de imports nenhum, e a licao ja foi paga uma vez: em `PaymentsModule` a
   * mesma ausencia derrubou CINCO servicos no boot, com `node dist/main`
   * saindo com codigo 1 e sem uma linha de log — a falha acontece antes de
   * existir logger. Ver `grafo-de-injecao.spec.ts`, que e o unico spec que
   * monta o container de verdade.
   */
  imports: [HttpTransportModule],
  controllers: [
    CommercialController,
    CommercialPlatformController,
    CommercialPlansPlatformController,
    BillingPlatformController,
    MercadoPagoBillingWebhookController,
  ],
  providers: [
    SuperAdminGuard,
    CommercialAdminService,
    CommercialProvisioningService,
    EntitlementsService,
    UsageReservationsService,
    ResourceCapacityService,
    BillingService,
    FakeBillingChargeProvider,
    DisabledBillingChargeProvider,
    MercadoPagoBillingChargeProvider,
    {
      provide: BILLING_CLOCK,
      useClass: SystemBillingClock,
    },
    {
      provide: BILLING_CHARGE_PROVIDER,
      inject: [
        ConfigService,
        FakeBillingChargeProvider,
        DisabledBillingChargeProvider,
        MercadoPagoBillingChargeProvider,
      ],
      useFactory: (
        config: ConfigService,
        fake: FakeBillingChargeProvider,
        disabled: DisabledBillingChargeProvider,
        mercadoPago: MercadoPagoBillingChargeProvider,
      ) =>
        selectBillingChargeProvider(
          config.get<string>('BILLING_CHARGE_PROVIDER', 'disabled'),
          fake,
          disabled,
          mercadoPago,
        ),
    },
    SubscriptionLifecycleService,
    SubscriptionLifecycleMonitor,
    BillingInvoiceReconcilerMonitor,
  ],
  exports: [
    CommercialAdminService,
    CommercialProvisioningService,
    EntitlementsService,
    UsageReservationsService,
    ResourceCapacityService,
    BillingService,
    SubscriptionLifecycleService,
  ],
})
export class CommercialModule {}
