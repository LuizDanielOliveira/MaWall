import { Controller, Get, UseGuards } from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { TenantsService } from './tenants.service';

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('tenants')
export class TenantsController {
  constructor(private readonly tenantsService: TenantsService) {}

  @RequirePermissions('system.access')
  @Get('current')
  current(@CurrentUser() user: JwtPayload) {
    return this.tenantsService.findCurrent(user.tenantId);
  }
}
