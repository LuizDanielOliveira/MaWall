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
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { PublicOrderInboxService } from './public-order-inbox.service';
import { RateLimitFailClosed } from '../rate-limit/rate-limit-failure-policy.decorator';

/**
 * Caixa de entrada dos pedidos vindos do link — o lado AUTENTICADO.
 *
 * Sem `@PublicRoute`: herda o `JwtAuthGuard` global. É aqui que um humano
 * decide se o pedido vira comida, e a decisão fica auditada com o nome de quem
 * a tomou.
 */
@RequireTransactionalMutations('public-order-inbox')
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('v1/storefront/orders')
export class PublicOrderInboxController {
  constructor(private readonly inbox: PublicOrderInboxService) {}

  /**
   * `queue=scheduled` e a aba de agendados (D2); o padrao continua sendo a fila
   * de agora, com a MESMA resposta de sempre.
   *
   * Valor desconhecido cai no padrao em vez de dar 400: uma tela antiga que
   * mande qualquer outra coisa precisa continuar vendo a fila, e nao um erro.
   */
  @RequirePermissions('order.view')
  @Get()
  list(
    @CurrentUser() user: JwtPayload,
    @Query('status') status?: PublicOrderTicketStatus,
    @Query('queue') queue?: string,
  ) {
    return this.inbox.list(
      user,
      status,
      queue === 'scheduled' ? 'scheduled' : 'now',
    );
  }

  @RequirePermissions('order.create')
  @RateLimitFailClosed()
  @Post(':id/accept')
  accept(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.inbox.accept(user, id);
  }

  @RequirePermissions('order.create')
  @RateLimitFailClosed()
  @Post(':id/reject')
  reject(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body('reason') reason: string,
  ) {
    return this.inbox.reject(user, id, reason);
  }
}
