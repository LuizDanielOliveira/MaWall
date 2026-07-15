import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { ImpactQueryDto } from './dto/impact-query.dto';
import { ImpactService } from './impact.service';

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('impact')
export class ImpactController {
  constructor(private readonly impactService: ImpactService) {}

  @RequirePermissions('report.view')
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  @Get('cockpit')
  cockpit(@CurrentUser() user: JwtPayload, @Query() query: ImpactQueryDto) {
    return this.impactService.cockpit(user, query);
  }
}
