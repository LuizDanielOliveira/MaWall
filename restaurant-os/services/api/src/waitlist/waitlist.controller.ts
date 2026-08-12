import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import {
  CreateWaitlistDto,
  SeatWaitlistDto,
  UpdateWaitlistDto,
  WaitlistQueryDto,
} from './dto/waitlist.dto';
import { WaitlistService } from './waitlist.service';

@RequireTransactionalMutations('waitlist')
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('waitlist')
export class WaitlistController {
  constructor(private readonly waitlistService: WaitlistService) {}

  @RequirePermissions('waitlist.manage')
  @Get()
  findAll(@CurrentUser() user: JwtPayload, @Query() query: WaitlistQueryDto) {
    return this.waitlistService.findAll(user, query);
  }

  @RequirePermissions('waitlist.manage')
  @Post()
  create(@CurrentUser() user: JwtPayload, @Body() dto: CreateWaitlistDto) {
    return this.waitlistService.create(user, dto);
  }

  @RequirePermissions('waitlist.manage')
  @Patch(':id')
  update(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateWaitlistDto,
  ) {
    return this.waitlistService.update(user, id, dto);
  }

  @RequirePermissions('waitlist.manage')
  @Patch(':id/call')
  call(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.waitlistService.call(user, id);
  }

  @RequirePermissions('waitlist.manage')
  @Patch(':id/seat')
  seat(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: SeatWaitlistDto,
  ) {
    return this.waitlistService.seat(user, id, dto);
  }

  @RequirePermissions('waitlist.manage')
  @Patch(':id/cancel')
  cancel(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.waitlistService.cancel(user, id);
  }

  @RequirePermissions('waitlist.manage')
  @Patch(':id/no-show')
  noShow(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.waitlistService.noShow(user, id);
  }
}
