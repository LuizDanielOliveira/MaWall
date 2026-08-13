import { Body, Controller, Get, Patch, UseGuards } from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { UpdateBranchSettingsDto } from './dto/update-branch-settings.dto';
import { SettingsService } from './settings.service';

@UseGuards(JwtAuthGuard, PermissionGuard)
@RequireTransactionalMutations('branch-settings')
@Controller('settings')
export class SettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  @RequirePermissions('settings.view')
  @Get('branch')
  getBranch(@CurrentUser() user: JwtPayload) {
    return this.settingsService.getBranchSettings(user);
  }

  /** Minimal, non-sensitive branch context for every authenticated surface. */
  @Get('regionalization')
  getRegionalization(@CurrentUser() user: JwtPayload) {
    return this.settingsService.getRegionalization(user);
  }

  @RequirePermissions('settings.view')
  @Get('effective')
  getEffective(@CurrentUser() user: JwtPayload) {
    return this.settingsService.getEffectiveSettings(user);
  }

  @RequirePermissions('system.access')
  @Get('operational-flags')
  getOperationalFlags(@CurrentUser() user: JwtPayload) {
    return this.settingsService.getOperationalFlags(user);
  }

  @RequirePermissions('settings.manage')
  @Patch('branch')
  updateBranch(
    @CurrentUser() user: JwtPayload,
    @Body() dto: UpdateBranchSettingsDto,
  ) {
    return this.settingsService.updateBranchSettings(user, dto);
  }
}
