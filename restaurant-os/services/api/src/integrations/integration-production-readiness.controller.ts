import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import {
  ReleaseCapabilityGuard,
  RequireReleaseCapability,
} from '../config/release-capability.guard';
import { IntegrationProductionReadinessService } from './integration-production-readiness.service';

@ApiTags('integrations')
@RequireReleaseCapability('INTEGRATION_WRITES_ENABLED')
@UseGuards(JwtAuthGuard, PermissionGuard, ReleaseCapabilityGuard)
@Controller('integrations')
export class IntegrationProductionReadinessController {
  constructor(
    private readonly readiness: IntegrationProductionReadinessService,
  ) {}

  /**
   * Checklist de prontidao do canal. Leitura pura — nao chama o parceiro e nao
   * grava nada, entao `settings.view` basta.
   */
  @Get('readiness')
  @RequirePermissions('settings.view')
  get(@CurrentUser() user: JwtPayload) {
    return this.readiness.readiness(user);
  }
}
