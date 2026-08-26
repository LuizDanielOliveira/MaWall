import { Module } from '@nestjs/common';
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
  controllers: [
    CommercialController,
    CommercialPlatformController,
    CommercialPlansPlatformController,
    BillingPlatformController,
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
      ],
      useFactory: (
        config: ConfigService,
        fake: FakeBillingChargeProvider,
        disabled: DisabledBillingChargeProvider,
      ) =>
        selectBillingChargeProvider(
          config.get<string>('BILLING_CHARGE_PROVIDER', 'disabled'),
          fake,
          disabled,
        ),
    },
    SubscriptionLifecycleService,
    SubscriptionLifecycleMonitor,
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
