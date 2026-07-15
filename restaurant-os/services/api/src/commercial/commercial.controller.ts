import { Controller, Get, UseGuards } from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { EntitlementsService } from './entitlements.service';

@UseGuards(JwtAuthGuard, PermissionGuard)
@RequirePermissions('settings.manage')
@Controller('commercial')
export class CommercialController {
  constructor(private readonly entitlements: EntitlementsService) {}

  @Get('entitlements')
  listEntitlements(@CurrentUser() user: JwtPayload) {
    return this.entitlements.resolveMany(user.tenantId, [
      'ai.recommendations.monthly',
      'ai.executions.monthly',
      'integrations.connections.max',
      'partner_api.applications.max',
      'partner_api.credentials.max',
      'partner_api.requests.monthly',
      'webhooks.endpoints.max',
      'webhooks.deliveries.monthly',
      'impact.analytics',
      'fiscal.mirror',
      'onboarding.guided',
    ]);
  }

  @Get('subscription')
  subscription(@CurrentUser() user: JwtPayload) {
    return this.entitlements.subscriptionSummary(user.tenantId);
  }

  @Get('usage')
  usage(@CurrentUser() user: JwtPayload) {
    return this.entitlements.usageSummary(user.tenantId);
  }
}
