import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  UseGuards,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentPermissions } from '../auth/decorators/current-permissions.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireIdempotency } from '../domain-events/require-idempotency.decorator';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { ConfirmOrderReadyDto } from './dto/confirm-order-ready.dto';
import { SnoozeOrderReadyDto } from './dto/snooze-order-ready.dto';
import { UndoSnoozeOrderReadyDto } from './dto/undo-snooze-order-ready.dto';
import { OrderReadyService, orderNotFound } from './order-ready.service';
import { ReadyActionAuthorityGuard } from './ready-action-authority.guard';

/**
 * As politicas de recibo das acoes do pronto. `execution: 'http'`: o
 * interceptor abre a transacao e o servico roda dentro dela (o recibo, o
 * pronto, a auditoria e o comando ao parceiro commitam juntos).
 *
 * O ponteiro e `/body/ticketIds` porque no modo `http` o comando assinado e
 * `{ params, query, body }`: a mesma lista em outra ordem e o mesmo toque.
 */
export const ORDER_READY_IDEMPOTENCY = {
  confirm: {
    scope: 'order-ready.confirm',
    receiptVersion: 1,
    execution: 'http',
    unorderedArrayPaths: ['/body/ticketIds'],
  },
  snooze: {
    scope: 'order-ready.snooze',
    receiptVersion: 1,
    execution: 'http',
    unorderedArrayPaths: ['/body/ticketIds'],
  },
} as const;

/**
 * O ID DO PEDIDO NA ROTA (defeito H4b-1, 16/11/2026). O pedido tem id uuid; o
 * que nao e uuid (o `%00` que o Express decodifica para o byte nulo, `abc`, um
 * uuid com sobra) recebe o mesmo 404 `ORDER_NOT_FOUND` de um uuid de outra
 * conta, sem chegar ao `$queryRaw` da trava, onde o Postgres recusa o byte
 * nulo (P2010) e a rota respondia 500.
 */
const ORDER_ID_PIPE = new ParseUUIDPipe({
  exceptionFactory: () => orderNotFound(),
});

/**
 * O PRONTO PELO TEMPO NA TELA DE TUDO (15/11/2026): confirmar o pronto de um
 * pedido inteiro, dar +5 min e desfazer o +5, e a hora do servidor com o modo
 * da filial.
 *
 * Piso `order.view` em todas (e a permissao da Tela de Tudo; Cozinha e Bar a
 * tem). As tres escritas passam ainda pelo `ReadyActionAuthorityGuard` (pelo
 * menos uma chave de pronto de praca), e o servico cobra a praca de CADA
 * comanda viva. Um pedido por chamada, como o "Aceitar N" de hoje.
 *
 * `@RequireTransactionalMutations('order-ready')` cobre o desfazer
 * (`order-ready.undo-snooze`); o confirmar e o +5 declaram a politica propria
 * por causa da lista sem ordem.
 */
@RequireTransactionalMutations('order-ready')
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('kitchen')
export class OrderReadyController {
  constructor(private readonly orderReady: OrderReadyService) {}

  /** A hora do servidor e o modo do pronto da filial (sem gravar nada). */
  @RequirePermissions('order.view')
  @Get('ready-clock')
  clock(@CurrentUser() user: JwtPayload) {
    return this.orderReady.clock(user);
  }

  @RequirePermissions('order.view')
  @UseGuards(ReadyActionAuthorityGuard)
  @RequireIdempotency(ORDER_READY_IDEMPOTENCY.confirm)
  @Patch('orders/:orderId/ready')
  confirm(
    @CurrentUser() user: JwtPayload,
    @CurrentPermissions() permissions: string[],
    @Param('orderId', ORDER_ID_PIPE) orderId: string,
    @Body() dto: ConfirmOrderReadyDto,
  ) {
    return this.orderReady.confirm(user, permissions, orderId, dto);
  }

  @RequirePermissions('order.view')
  @UseGuards(ReadyActionAuthorityGuard)
  @RequireIdempotency(ORDER_READY_IDEMPOTENCY.snooze)
  @Patch('orders/:orderId/snooze')
  snooze(
    @CurrentUser() user: JwtPayload,
    @CurrentPermissions() permissions: string[],
    @Param('orderId', ORDER_ID_PIPE) orderId: string,
    @Body() dto: SnoozeOrderReadyDto,
  ) {
    return this.orderReady.snooze(user, permissions, orderId, dto);
  }

  @RequirePermissions('order.view')
  @UseGuards(ReadyActionAuthorityGuard)
  @Patch('orders/:orderId/snooze/undo')
  undoSnooze(
    @CurrentUser() user: JwtPayload,
    @CurrentPermissions() permissions: string[],
    @Param('orderId', ORDER_ID_PIPE) orderId: string,
    @Body() dto: UndoSnoozeOrderReadyDto,
  ) {
    return this.orderReady.undoSnooze(user, permissions, orderId, dto);
  }
}
