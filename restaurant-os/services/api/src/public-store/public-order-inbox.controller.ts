import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PublicOrderTicketStatus } from '@prisma/client';
import { isSupportSessionPayload, type JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { PublicOrderInboxService } from './public-order-inbox.service';
/*
 * A DERIVACAO DO TOKEN MORA AQUI, E NAO NO SERVICO — pelo mesmo motivo ja
 * escrito em `public-store.controller`: `public-order.service` importa
 * `PublicOrderInboxService` para o aceite automatico, entao importar de volta
 * la dentro fecharia um ciclo de modulos. Ciclo com classe injetavel no meio
 * nao quebra a compilacao: quebra o `design:paramtypes` do Nest no boot. O
 * controller ninguem importa, entao ele e o lugar sem ciclo.
 */
import { derivedTrackingTokenForHash } from './public-order.service';
import { publicStoreTokenKeyring } from './public-store-token-keyring';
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
  constructor(
    private readonly inbox: PublicOrderInboxService,
    private readonly config: ConfigService,
  ) {}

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
      this.derivadorDeLink(user),
    );
  }

  /**
   * QUEM PODE RECEBER O LINK DE ACOMPANHAMENTO DO CLIENTE.
   *
   * O token e o comprovante do cliente e nao esta guardado em lugar nenhum: o
   * banco tem so o SHA-256, e o que sai daqui e RECALCULADO do id do ticket com
   * o segredo do ambiente. So sai quando o hash recalculado bate com o
   * guardado — ticket antigo, de quando o token ainda era aleatorio, devolve
   * `null` e a tela manda a mensagem sem link (que e o comportamento honesto:
   * link que abre "pedido nao encontrado" e pior que link nenhum).
   *
   * SESSAO DE SUPORTE FICA DE FORA. Enquanto o ticket esta em revisao, o token
   * nao so mostra o pedido: ele CANCELA (`POST /t/:token/cancel`), e a
   * desistencia fica assinada como se fosse do cliente. Sessao de suporte e
   * READ_ONLY por contrato — dar a ela um caminho de escrita, ainda por cima
   * com a assinatura de outra pessoa, seria furar o proprio recorte.
   */
  private derivadorDeLink(user: JwtPayload) {
    if (isSupportSessionPayload(user)) return undefined;
    let segredos: readonly string[];
    try {
      segredos = publicStoreTokenKeyring(this.config).verification;
    } catch {
      // O keyring EXIGE segredo em producao, e esta certo: e ele que assina
      // cotacao, carrinho e acompanhamento. Mas aqui o token e enfeite da
      // mensagem — deixar a excecao subir tiraria a FILA INTEIRA do ar por
      // causa de um link. Sem segredo, a fila responde como sempre respondeu.
      return undefined;
    }
    return (ticketId: string, trackingTokenHash: string) =>
      derivedTrackingTokenForHash(ticketId, trackingTokenHash, segredos)
        ?.token ?? null;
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
