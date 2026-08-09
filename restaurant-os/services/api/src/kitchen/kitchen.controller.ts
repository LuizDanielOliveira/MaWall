import {
  BadRequestException,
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
import { TicketActionDto } from './dto/ticket-action.dto';
import { TicketQueryDto } from './dto/ticket-query.dto';
import { KitchenService } from './kitchen.service';
import { KitchenRankingService } from './kitchen-ranking.service';

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('kitchen')
export class KitchenController {
  constructor(
    private readonly kitchenService: KitchenService,
    private readonly kitchenRankingService: KitchenRankingService,
  ) {}

  // Fila priorizada (Fase 4) servida da projeção item-level: determinística e
  // explicável (cada item traz os fatores que justificam sua posição).
  @RequirePermissions('kitchen.queue.view')
  @Get('ranking')
  ranking(@CurrentUser() user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }
    return this.kitchenRankingService.rank(user.tenantId, user.branchId);
  }

  @RequirePermissions('kitchen.queue.view')
  @Get('tickets')
  findTickets(@CurrentUser() user: JwtPayload, @Query() query: TicketQueryDto) {
    return this.kitchenService.findTickets(user, 'kitchen', query);
  }

  @RequirePermissions('kitchen.queue.view')
  @Get('tickets/:id')
  findOne(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.kitchenService.findOne(user, 'kitchen', id);
  }

  @RequirePermissions('kitchen.item.start')
  @SkipHttpIdempotency()
  @Patch('tickets/:id/start')
  start(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: TicketActionDto,
  ) {
    return this.kitchenService.startTicket(user, 'kitchen', id, dto);
  }

  @RequirePermissions('kitchen.item.start')
  @Patch('tickets/:id/prioritize')
  prioritize(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: TicketActionDto,
  ) {
    return this.kitchenService.prioritizeTicket(user, 'kitchen', id, dto);
  }

  @RequirePermissions('kitchen.item.ready')
  @SkipHttpIdempotency()
  @Patch('tickets/:id/ready')
  ready(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: TicketActionDto,
  ) {
    return this.kitchenService.readyTicket(user, 'kitchen', id, dto);
  }

  @RequirePermissions('kitchen.item.ready')
  @SkipHttpIdempotency()
  @Patch('tickets/:id/items/:itemId/ready')
  readyItem(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('itemId') itemId: string,
  ) {
    return this.kitchenService.readyItem(user, 'kitchen', id, itemId);
  }

  @RequirePermissions('kitchen.item.ready')
  @SkipHttpIdempotency()
  @Patch('tickets/:id/deliver')
  deliver(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: TicketActionDto,
  ) {
    return this.kitchenService.deliverTicket(user, 'kitchen', id, dto);
  }
}
