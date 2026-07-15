import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { SuperAdminGuard } from '../auth/guards/super-admin.guard';
import { OnboardingService } from './onboarding.service';

@UseGuards(JwtAuthGuard, SuperAdminGuard)
@Controller('platform/tenants/:tenantId/onboarding')
export class OnboardingPlatformController {
  constructor(private readonly onboarding: OnboardingService) {}

  @Get()
  summary(@Param('tenantId') tenantId: string) {
    return this.onboarding.platformSummary(tenantId);
  }
}
