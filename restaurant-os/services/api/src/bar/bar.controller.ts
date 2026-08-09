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
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { TicketActionDto } from '../kitchen/dto/ticket-action.dto';
import { TicketQueryDto } from '../kitchen/dto/ticket-query.dto';
import { KitchenService } from '../kitchen/kitchen.service';

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('bar')
export class BarController {
  constructor(private readonly kitchenService: KitchenService) {}

  @RequirePermissions('bar.queue.view')
  @Get('tickets')
  findTickets(@CurrentUser() user: JwtPayload, @Query() query: TicketQueryDto) {
    return this.kitchenService.findTickets(user, 'bar', query);
  }

  @RequirePermissions('bar.queue.view')
  @Get('tickets/:id')
  findOne(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.kitchenService.findOne(user, 'bar', id);
  }

  @RequirePermissions('bar.item.start')
  @SkipHttpIdempotency()
  @Patch('tickets/:id/start')
  start(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: TicketActionDto,
  ) {
    return this.kitchenService.startTicket(user, 'bar', id, dto);
  }

  @RequirePermissions('bar.item.start')
  @Patch('tickets/:id/prioritize')
  prioritize(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: TicketActionDto,
  ) {
    return this.kitchenService.prioritizeTicket(user, 'bar', id, dto);
  }

  @RequirePermissions('bar.item.ready')
  @SkipHttpIdempotency()
  @Patch('tickets/:id/ready')
  ready(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: TicketActionDto,
  ) {
    return this.kitchenService.readyTicket(user, 'bar', id, dto);
  }

  @RequirePermissions('bar.item.ready')
  @SkipHttpIdempotency()
  @Patch('tickets/:id/items/:itemId/ready')
  readyItem(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('itemId') itemId: string,
  ) {
    return this.kitchenService.readyItem(user, 'bar', id, itemId);
  }

  @RequirePermissions('bar.item.ready')
  @SkipHttpIdempotency()
  @Patch('tickets/:id/deliver')
  deliver(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: TicketActionDto,
  ) {
    return this.kitchenService.deliverTicket(user, 'bar', id, dto);
  }
}
