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
  CreateReservationDto,
  ReservationQueryDto,
  SeatReservationDto,
  SuggestTablesQueryDto,
  UpdateReservationDto,
} from './dto/reservation.dto';
import { ReservationsService } from './reservations.service';

@RequireTransactionalMutations('reservation')
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('reservations')
export class ReservationsController {
  constructor(private readonly reservationsService: ReservationsService) {}

  @RequirePermissions('reservation.manage')
  @Get()
  findAll(
    @CurrentUser() user: JwtPayload,
    @Query() query: ReservationQueryDto,
  ) {
    return this.reservationsService.findAll(user, query);
  }

  @RequirePermissions('reservation.manage')
  @Get('suggestions/tables')
  suggest(
    @CurrentUser() user: JwtPayload,
    @Query() query: SuggestTablesQueryDto,
  ) {
    return this.reservationsService.suggestTables(user, query);
  }

  @RequirePermissions('reservation.manage')
  @Get(':id')
  findOne(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.reservationsService.findOne(user, id);
  }

  @RequirePermissions('reservation.manage')
  @Post()
  create(@CurrentUser() user: JwtPayload, @Body() dto: CreateReservationDto) {
    return this.reservationsService.create(user, dto);
  }

  @RequirePermissions('reservation.manage')
  @Patch(':id')
  update(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateReservationDto,
  ) {
    return this.reservationsService.update(user, id, dto);
  }

  @RequirePermissions('reservation.manage')
  @Patch(':id/confirm')
  confirm(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.reservationsService.confirm(user, id);
  }

  @RequirePermissions('reservation.manage')
  @Patch(':id/seat')
  seat(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: SeatReservationDto,
  ) {
    return this.reservationsService.seat(user, id, dto);
  }

  @RequirePermissions('reservation.manage')
  @Patch(':id/cancel')
  cancel(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.reservationsService.cancel(user, id);
  }

  @RequirePermissions('reservation.manage')
  @Patch(':id/no-show')
  noShow(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.reservationsService.noShow(user, id);
  }
}
