import { Module } from '@nestjs/common';
import { SuperAdminGuard } from '../auth/guards/super-admin.guard';
import { CommercialController } from './commercial.controller';
import { BillingPlatformController } from './billing-platform.controller';
import { BillingService } from './billing.service';
import {
  CommercialPlansPlatformController,
  CommercialPlatformController,
} from './commercial-platform.controller';
import { CommercialAdminService } from './commercial-admin.service';
import { CommercialProvisioningService } from './commercial-provisioning.service';
import { EntitlementsService } from './entitlements.service';
import { UsageReservationsService } from './usage-reservations.service';
import { ResourceCapacityService } from './resource-capacity.service';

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
  ],
  exports: [
    CommercialAdminService,
    CommercialProvisioningService,
    EntitlementsService,
    UsageReservationsService,
    ResourceCapacityService,
    BillingService,
  ],
})
export class CommercialModule {}
