import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { CloseShiftDto, OpenShiftDto } from './dto/shift.dto';
import { ShiftsService } from './shifts.service';

@RequireTransactionalMutations('shift')
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('shifts')
export class ShiftsController {
  constructor(private readonly shiftsService: ShiftsService) {}

  @RequirePermissions('shift.view')
  @Get('current')
  findCurrent(@CurrentUser() user: JwtPayload) {
    return this.shiftsService.findCurrent(user);
  }

  @RequirePermissions('shift.view')
  @Get()
  findAll(@CurrentUser() user: JwtPayload) {
    return this.shiftsService.findAll(user);
  }

  @RequirePermissions('shift.view')
  @Get(':id/summary')
  getSummary(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.shiftsService.getSummary(user, id);
  }

  @RequirePermissions('shift.manage')
  @Post('open')
  open(@CurrentUser() user: JwtPayload, @Body() dto: OpenShiftDto) {
    return this.shiftsService.open(user, dto);
  }

  @RequirePermissions('shift.manage')
  @Post(':id/close')
  close(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: CloseShiftDto,
  ) {
    return this.shiftsService.close(user, id, dto);
  }
}
