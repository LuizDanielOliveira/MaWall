import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { StepUpGuard } from '../auth/guards/step-up.guard';
import { SuperAdminGuard } from '../auth/guards/super-admin.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { BillingService } from './billing.service';

@RequireTransactionalMutations('billing-platform')
@UseGuards(JwtAuthGuard, SuperAdminGuard)
@Controller('platform')
export class BillingPlatformController {
  constructor(private readonly billing: BillingService) {}

  @Post('billing/:provider/events/:eventId')
  @UseGuards(StepUpGuard)
  ingest(
    @Param('provider') provider: string,
    @Param('eventId') eventId: string,
    @Body() body: unknown,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.billing.ingest(provider, eventId, body, user.sub);
  }

  @Get('tenants/:tenantId/commercial/billing')
  ledger(@Param('tenantId') tenantId: string) {
    return this.billing.ledger(tenantId);
  }

  @Post('tenants/:tenantId/commercial/billing/reconcile')
  @UseGuards(StepUpGuard)
  reconcile(
    @Param('tenantId') tenantId: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.billing.reconcile(tenantId, user.sub);
  }
}
