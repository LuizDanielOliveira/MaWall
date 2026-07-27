import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { PublicOrderTicketStatus } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { PublicOrderInboxService } from './public-order-inbox.service';

/**
 * Caixa de entrada dos pedidos vindos do link — o lado AUTENTICADO.
 *
 * Sem `@PublicRoute`: herda o `JwtAuthGuard` global. É aqui que um humano
 * decide se o pedido vira comida, e a decisão fica auditada com o nome de quem
 * a tomou.
 */
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('v1/storefront/orders')
export class PublicOrderInboxController {
  constructor(private readonly inbox: PublicOrderInboxService) {}

  @RequirePermissions('order.view')
  @Get()
  list(
    @CurrentUser() user: JwtPayload,
    @Query('status') status?: PublicOrderTicketStatus,
  ) {
    return this.inbox.list(user, status);
  }

  @RequirePermissions('order.create')
  @Post(':id/accept')
  accept(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.inbox.accept(user, id);
  }

  @RequirePermissions('order.create')
  @Post(':id/reject')
  reject(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body('reason') reason: string,
  ) {
    return this.inbox.reject(user, id, reason);
  }
}
