import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { StepUpGuard } from '../auth/guards/step-up.guard';
import { SuperAdminGuard } from '../auth/guards/super-admin.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import {
  ReleaseCapabilityGuard,
  RequireReleaseCapability,
} from '../config/release-capability.guard';
import { IntegrationConnectionsService } from './integration-connections.service';

@RequireTransactionalMutations('integration-platform')
@RequireReleaseCapability('INTEGRATION_WRITES_ENABLED')
@UseGuards(JwtAuthGuard, SuperAdminGuard, ReleaseCapabilityGuard)
@Controller('platform/tenants/:tenantId/integrations')
export class IntegrationsPlatformController {
  constructor(private readonly connections: IntegrationConnectionsService) {}

  @Get('data-health')
  dataHealth(@Param('tenantId') tenantId: string) {
    return this.connections.dataHealthForTenant(tenantId);
  }

  @Post('branches/:branchId/secrets/:provider/environment')
  @UseGuards(StepUpGuard)
  importEnvironmentSecret(
    @CurrentUser() user: JwtPayload,
    @Param('tenantId') tenantId: string,
    @Param('branchId') branchId: string,
    @Param('provider') provider: string,
    @Body() body: { environmentRef?: string },
  ) {
    return this.connections.importEnvironmentSecret({
      tenantId,
      branchId,
      provider,
      environmentRef: String(body.environmentRef ?? ''),
      actorId: user.sub,
    });
  }
}
