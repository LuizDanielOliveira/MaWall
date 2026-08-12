import {
  Body,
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
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { AlertQueryDto } from './dto/alert-query.dto';
import { AssignAlertDto } from './dto/assign-alert.dto';
import { DismissAlertDto } from './dto/dismiss-alert.dto';
import { NoteAlertDto } from './dto/note-alert.dto';
import { SnoozeAlertDto } from './dto/snooze-alert.dto';
import { OperationalAlertsService } from './operational-alerts.service';

@UseGuards(JwtAuthGuard, PermissionGuard)
@RequireTransactionalMutations('operational-alert')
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

  @RequirePermissions('alert.manage')
  @Get('assignable-users')
  assignableUsers(@CurrentUser() user: JwtPayload) {
    return this.alertsService.assignableUsers(user);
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
  dismiss(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: DismissAlertDto,
  ) {
    return this.alertsService.dismiss(user, id, body.reason);
  }

  @RequirePermissions('alert.manage')
  @Patch(':id/assign')
  assign(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: AssignAlertDto,
  ) {
    return this.alertsService.assign(user, id, body);
  }

  @RequirePermissions('alert.manage')
  @Patch(':id/snooze')
  snooze(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: SnoozeAlertDto,
  ) {
    return this.alertsService.snooze(user, id, body);
  }

  @RequirePermissions('alert.manage')
  @Patch(':id/note')
  note(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: NoteAlertDto,
  ) {
    return this.alertsService.note(user, id, body);
  }
}
