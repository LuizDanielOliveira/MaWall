import {
  Controller,
  Get,
  Param,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { AlertQueryDto } from './dto/alert-query.dto';
import { OperationalAlertsService } from './operational-alerts.service';

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('operational-alerts')
export class OperationalAlertsController {
  constructor(private readonly alertsService: OperationalAlertsService) {}

  @RequirePermissions('alert.view')
  @Get()
  list(@CurrentUser() user: JwtPayload, @Query() query: AlertQueryDto) {
    return this.alertsService.list(user, query);
  }

  @RequirePermissions('alert.view')
  @Get('summary')
  summary(@CurrentUser() user: JwtPayload) {
    return this.alertsService.summary(user);
  }

  @RequirePermissions('alert.view')
  @Get(':id/context')
  context(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.alertsService.context(user, id);
  }

  @RequirePermissions('alert.manage')
  @Patch(':id/acknowledge')
  acknowledge(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.alertsService.acknowledge(user, id);
  }

  @RequirePermissions('alert.manage')
  @Patch(':id/resolve')
  resolve(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.alertsService.resolve(user, id);
  }

  @RequirePermissions('alert.manage')
  @Patch(':id/dismiss')
  dismiss(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.alertsService.dismiss(user, id);
  }
}
