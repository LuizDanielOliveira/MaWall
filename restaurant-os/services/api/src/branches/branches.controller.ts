import { Controller, Get, UseGuards } from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { BranchesService } from './branches.service';

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('branches')
export class BranchesController {
  constructor(private readonly branchesService: BranchesService) {}

  @RequirePermissions('system.access')
  @Get('current')
  current(@CurrentUser() user: JwtPayload) {
    return this.branchesService.findCurrent(user.branchId);
  }

  @RequirePermissions('branch.manage')
  @Get()
  findAll(@CurrentUser() user: JwtPayload) {
    return this.branchesService.findByTenant(user.tenantId);
  }
}
