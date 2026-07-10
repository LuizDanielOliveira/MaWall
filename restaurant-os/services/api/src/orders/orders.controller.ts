import {
  BadRequestException,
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
import { AddOrderItemDto } from './dto/add-order-item.dto';
import { CancelOrderDto } from './dto/cancel-order.dto';
import { CancelOrderItemDto } from './dto/cancel-order-item.dto';
import { CreateOrderDto } from './dto/create-order.dto';
import { CreateDirectOrderDto } from './dto/create-direct-order.dto';
import { OrderQueryDto } from './dto/order-query.dto';
import { SendOrderDto } from './dto/send-order.dto';
import { UpdateOrderItemDto } from './dto/update-order-item.dto';
import { OrdersService } from './orders.service';
import { OrderStateQueryService } from './order-state.query';
import { DirectOrderService } from './direct-order.service';
import { OrderChannel } from '@prisma/client';

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('orders')
export class OrdersController {
  constructor(
    private readonly ordersService: OrdersService,
    private readonly orderStateQuery: OrderStateQueryService,
    private readonly directOrders: DirectOrderService,
  ) {}

  // Diagnóstico do spine: consistência do read model (OrderStateView) vs a
  // verdade CRUD. Declarado ANTES de @Get(':id') para não casar como param.
  @RequirePermissions('order.view')
  @Get('projection/consistency')
  checkProjectionConsistency(@CurrentUser() user: JwtPayload) {
    return this.orderStateQuery.checkConsistency(
      user.tenantId,
      user.branchId ?? undefined,
    );
  }

  @RequirePermissions('order.view')
  @Get('projection/session/:tableSessionId')
  projectionBySession(
    @CurrentUser() user: JwtPayload,
    @Param('tableSessionId') tableSessionId: string,
  ) {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }
    return this.orderStateQuery.bySession(
      user.tenantId,
      user.branchId,
      tableSessionId,
    );
  }

  @RequirePermissions('order.view')
  @Get()
  findAll(
    @CurrentUser() user: JwtPayload,
    @Query() query: OrderQueryDto,
  ) {
    return this.ordersService.findAll(user, query);
  }

  @RequirePermissions('order.view')
  @Get('session/:tableSessionId')
  findBySession(
    @CurrentUser() user: JwtPayload,
    @Param('tableSessionId') tableSessionId: string,
  ) {
    return this.ordersService.findBySession(user, tableSessionId);
  }

  @RequirePermissions('order.view')
  @Get(':id')
  findOne(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.ordersService.findOne(user, id);
  }

  @RequirePermissions('order.create')
  @Post('direct')
  createDirect(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateDirectOrderDto,
  ) {
    if (
      dto.channel !== OrderChannel.COUNTER &&
      dto.channel !== OrderChannel.TAKEAWAY
    ) {
      throw new BadRequestException(
        'Use mesa para consumo local ou o fluxo de delivery para entrega.',
      );
    }
    return this.directOrders.create(user, {
      channel: dto.channel,
      customerName: dto.customerName,
      customerPhone: dto.customerPhone,
      fulfillmentNote: dto.fulfillmentNote,
      items: dto.items,
    });
  }

  @RequirePermissions('order.create')
  @Post()
  create(@CurrentUser() user: JwtPayload, @Body() dto: CreateOrderDto) {
    return this.ordersService.create(user, dto);
  }

  @RequirePermissions('order.item.add')
  @Post(':id/items')
  addItem(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: AddOrderItemDto,
  ) {
    return this.ordersService.addItem(user, id, dto);
  }

  @RequirePermissions('order.item.add')
  @Patch(':id/items/:itemId')
  updateItem(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Body() dto: UpdateOrderItemDto,
  ) {
    return this.ordersService.updateItem(user, id, itemId, dto);
  }

  @RequirePermissions('order.item.cancel')
  @Patch(':id/items/:itemId/cancel')
  cancelItem(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Body() dto: CancelOrderItemDto,
  ) {
    return this.ordersService.cancelItem(user, id, itemId, dto);
  }

  @RequirePermissions('order.send_to_kitchen')
  @Patch(':id/send')
  send(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: SendOrderDto,
  ) {
    return this.ordersService.send(user, id, dto);
  }

  @RequirePermissions('order.item.cancel')
  @Patch(':id/cancel')
  cancel(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: CancelOrderDto,
  ) {
    return this.ordersService.cancel(user, id, dto);
  }
}
