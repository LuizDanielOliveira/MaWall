import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { IntegrationProductionReadinessService } from './integration-production-readiness.service';

@ApiTags('integrations')
// Readiness must explain a disabled runtime without requiring it to be enabled.
// No external request, state change or credential is exposed by this endpoint.
@UseGuards(JwtAuthGuard, PermissionGuard)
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
  get(
    @CurrentUser() user: JwtPayload,
    @Query('connection') connection?: string,
  ) {
    return this.readiness.readiness(user, connection);
  }
}
