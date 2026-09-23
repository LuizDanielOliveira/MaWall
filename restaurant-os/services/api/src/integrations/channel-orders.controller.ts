import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Optional,
  Param,
  Post,
  Query,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import {
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import {
  ReleaseCapabilityGuard,
  RequireReleaseCapability,
} from '../config/release-capability.guard';
import { RequireIdempotency } from '../domain-events/require-idempotency.decorator';
import {
  isCursorRequest,
  OpaqueCursorCodec,
} from '../common/pagination/cursor-page';
import { ChannelOrderReviewService } from './channel-order-review.service';
import { AwaitingChannelOrdersQueryDto } from './dto/awaiting-channel-orders-query.dto';
import { MenuStockService } from './menu-stock.service';
import { RateLimitFailClosed } from '../rate-limit/rate-limit-failure-policy.decorator';
import { IfoodOrdersScopeGuard } from './ifood-orders-scope.guard';

export class RejectChannelOrderDto {
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  reason!: string;

  /**
   * Codigo do CATALOGO DO PARCEIRO (GET :id/cancellation-reasons). Opcional
   * no DTO porque nem todo canal o exige — mas quando a conexao suporta
   * cancelamento no parceiro, o servico devolve 400 sem ele.
   */
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  cancellationCode?: string;
}

/**
 * Cancelamento de pedido JA ACEITO: mesmo corpo da recusa (motivo + codigo do
 * catalogo do parceiro). Classe propria para a rota ter DTO com nome honesto
 * e poder divergir amanha sem arrastar a recusa junto.
 */
export class CancelChannelOrderDto extends RejectChannelOrderDto {}

/** Resposta de disputa da Plataforma de Negociacao. */
export class RespondDisputeDto {
  @IsIn(['ACCEPT', 'REJECT', 'ALTERNATIVE'])
  kind!: 'ACCEPT' | 'REJECT' | 'ALTERNATIVE';

  /**
   * Corpo da ALTERNATIVA (REFUND com valor, ADDITIONAL_TIME com minutos) —
   * o shape e do parceiro e passa integro para o adapter.
   */
  @IsOptional()
  @IsObject()
  body?: Record<string, unknown>;
}

/**
 * Codigo de coleta/entrega digitado na tela. Sem comprimento fixo de
 * proposito: o contrato do parceiro manda nao assumir tamanho.
 */
export class ChannelOrderCodeDto {
  @IsString()
  @MinLength(1)
  @MaxLength(32)
  code!: string;
}

/**
 * Fila de aceite dos pedidos que chegam de canais externos.
 *
 * Fora de `IntegrationsController` de proposito: aquele controlador inteiro
 * exige `settings.manage`, permissao de quem configura integracoes. Quem aceita
 * pedido e quem opera o salao, e exigir permissao de configuracao deixaria o
 * pedido do iFood parado esperando um administrador.
 */
@RequireTransactionalMutations('channel-order')
@RequireReleaseCapability('IFOOD_ORDERS_ENABLED')
@UseGuards(
  JwtAuthGuard,
  PermissionGuard,
  ReleaseCapabilityGuard,
  IfoodOrdersScopeGuard,
)
@Controller('channel-orders')
export class ChannelOrdersController {
  constructor(
    private readonly review: ChannelOrderReviewService,
    private readonly menuStock: MenuStockService,
    @Optional() private readonly cursors?: OpaqueCursorCodec,
  ) {}

  /**
   * Diagnostico cardapio x estoque.
   *
   * Fica neste controlador porque a pergunta que ele responde e de CANAL: o
   * caso caro e o produto publicado no marketplace sem lastro de estoque.
   * Exige permissao de produto E de estoque — a resposta cruza os dois, e quem
   * so pode ver um dos lados nao deveria receber o cruzamento.
   */
  @Get('menu-stock-diagnosis')
  @RequirePermissions('product.view', 'inventory.view')
  menuStockDiagnosis(@CurrentUser() user: JwtPayload) {
    return this.menuStock.diagnose(user);
  }

  @Get('awaiting')
  @RequirePermissions('order.view')
  async awaiting(
    @CurrentUser() user: JwtPayload,
    @Query()
    query: AwaitingChannelOrdersQueryDto = new AwaitingChannelOrdersQueryDto(),
  ) {
    if (!isCursorRequest(query)) {
      return this.review.listAwaiting(user);
    }
    if (!user.branchId) {
      throw new BadRequestException({
        code: 'ACTIVE_BRANCH_REQUIRED',
        message: 'Usuario sem filial ativa.',
      });
    }
    const cursors = this.cursorCodec();
    const request = cursors.prepare(query, {
      tenantId: user.tenantId,
      branchId: user.branchId,
      resource: 'channel-orders-awaiting',
      filters: { sort: query.sort ?? 'recent' },
    });
    const result = await this.review.listAwaitingPage(
      user,
      request,
      query.sort ?? 'recent',
    );
    return {
      ...cursors.page(result.rows, request, ({ createdAt, id }) => ({
        createdAt,
        id,
      })),
      summary: result.summary,
    };
  }

  /** Mesma permissao de mandar para a cozinha: e exatamente o que o aceite faz. */
  @RateLimitFailClosed()
  @Post(':id/accept')
  @HttpCode(200)
  @RequirePermissions('order.send_to_kitchen')
  accept(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.review.accept(user, id);
  }

  @RateLimitFailClosed()
  @Post(':id/reject')
  @HttpCode(200)
  @RequirePermissions('order.item.cancel')
  reject(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: RejectChannelOrderDto,
  ) {
    return this.review.reject(user, id, body.reason, body.cancellationCode);
  }

  /**
   * Cancela um pedido do iFood JA ACEITO pedindo o cancelamento ao parceiro
   * (requestCancellation com codigo do catalogo). E o passo
   * "confirmar -> cancelar" da homologacao: ate esta rota existir, o pedido
   * aceito so tinha o cancelamento generico, que parava a cozinha e deixava o
   * pedido vivo no iFood.
   *
   * Mesma permissao, mesmo rate limit e mesma idempotencia HTTP da recusa —
   * e o mesmo ato, so que depois do aceite. 200 e nao 202 porque o efeito
   * LOCAL e sincrono (pedido, comandas e corrida caem na resposta); so o
   * desfecho no parceiro chega depois, pelo polling.
   */
  @RateLimitFailClosed()
  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermissions('order.item.cancel')
  cancel(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: CancelChannelOrderDto,
  ) {
    return this.review.cancelAccepted(user, id, {
      reason: body.reason,
      cancellationCode: body.cancellationCode,
    });
  }

  /**
   * REABRE um pedido do iFood cujo cancelamento o parceiro recusou (ou nao
   * confirmou): o pedido esta CANCELLED aqui e VIVO la. Devolve pedido,
   * itens, comandas e corrida ao estado guardado no payload do
   * REQUEST_CANCELLATION, fecha a pendencia do alerta e abandona a linha
   * recusada do diario. Mesma permissao do cancelamento: quem pode cancelar
   * e quem pode desfazer o cancelamento. Idempotencia HTTP REQUERIDA: o
   * duplo clique nao pode reabrir duas vezes (o segundo falha por CAS, mas
   * o recibo poupa o 409 na tela).
   */
  @RateLimitFailClosed()
  @Post(':id/reopen')
  @HttpCode(200)
  @RequirePermissions('order.item.cancel')
  reopen(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.review.reopen(user, id);
  }

  /**
   * Motivos de cancelamento do CATALOGO DO PARCEIRO, ao vivo — a lista
   * exibida vem SEMPRE da API (hardcode reprova homologacao). Mesma permissao
   * da recusa: quem ve os motivos e quem vai recusar.
   */
  @Get(':id/cancellation-reasons')
  @RequirePermissions('order.item.cancel')
  cancellationReasons(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ) {
    return this.review.cancellationReasons(user, id);
  }

  /** Disputas ABERTAS da filial, prazo mais curto primeiro. */
  @Get('disputes')
  @RequirePermissions('order.view')
  disputes(@CurrentUser() user: JwtPayload) {
    return this.review.listDisputes(user);
  }

  /**
   * Responde uma disputa ANTES do prazo (accept/reject/alternativa). Muda
   * dinheiro e estado no parceiro: mesma permissao de cancelar item, nunca
   * leitura.
   */
  @RateLimitFailClosed()
  @Post('disputes/:disputeId/respond')
  @HttpCode(200)
  // Era `CANONICAL_DEFAULT_OFF` (500 com INTEGRATION_WRITES_ENABLED ligado).
  // `execution: 'domain'`: a resposta a disputa e uma chamada inline ao
  // provedor, que so aceita UMA decisao por disputa — a segunda e conflito la.
  @RequireIdempotency({
    scope: 'channel-order.respond-dispute',
    execution: 'domain',
  })
  @RequirePermissions('order.item.cancel')
  respondDispute(
    @CurrentUser() user: JwtPayload,
    @Param('disputeId') disputeId: string,
    @Body() body: RespondDisputeDto,
  ) {
    return this.review.respondDispute(user, disputeId, body);
  }

  /**
   * "Avisar que esta pronto" (readyToPickup): obrigatorio em TAKEOUT,
   * permitido em DELIVERY como aviso de coleta. 202: o comando e assincrono
   * (diario -> parceiro -> evento RTP no polling).
   *
   * `order.notify_ready`, NAO `order.send_to_kitchen`. Quem sabe que o pedido
   * ficou pronto e quem produziu, e o passe do KDS e o gatilho natural — mas
   * `order.send_to_kitchen` e a MESMA permissao que ACEITA pedido de canal
   * (rota acima), e a cozinha nao pode assumir o compromisso comercial da
   * loja. Com a permissao errada aqui, o papel 'Cozinha' semeado nao
   * conseguia disparar por caminho nenhum: o sinal obrigatorio de TAKEOUT
   * simplesmente nao acontecia, e a sacola esperava no balcao.
   */
  @RateLimitFailClosed()
  @Post(':id/ready')
  @HttpCode(202)
  @RequirePermissions('order.notify_ready')
  ready(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.review.notifyReady(user, id);
  }

  /**
   * "Saiu para entrega" (dispatch do modulo Order) com frota PROPRIA. 202: o
   * comando e assincrono (diario -> parceiro).
   *
   * `delivery.dispatch`, a MESMA permissao que despacha na Central de Rotas —
   * porque e literalmente o mesmo ato, so que para a loja que entrega sem
   * passar pela Central. Nao e `order.notify_ready` (aviso de producao) nem
   * `order.send_to_kitchen` (que ACEITA pedido de canal): quem despacha e quem
   * opera a frota.
   *
   * Quem usa a Central de Rotas nao precisa desta rota — a varredura de
   * progresso enfileira o mesmo comando com a mesma chave quando a entrega vai
   * a DISPATCHED, e chamar os dois nao duplica nada.
   */
  @RateLimitFailClosed()
  @Post(':id/dispatch')
  @HttpCode(202)
  @RequirePermissions('delivery.dispatch')
  dispatch(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.review.notifyDispatched(user, id);
  }

  /**
   * Resposta da loja ao CANCELAMENTO PEDIDO PELO CLIENTE
   * (CONSUMER_CANCELLATION_REQUESTED): aceitar ou negar. 202: o comando e
   * assincrono (diario -> parceiro -> CONSUMER_CANCELLATION_ACCEPTED/DENIED no
   * polling). Sem resposta o parceiro decide sozinho e a loja e penalizada.
   *
   * `order.item.cancel`, a MESMA permissao da recusa e do cancelamento no
   * parceiro: aceitar aqui cancela o pedido (o CAN vem em seguida), e quem
   * pode cancelar e quem pode decidir. Idempotencia HTTP REQUERIDA (duplo
   * clique nao pode virar duas decisoes — a segunda seria 409 do parceiro).
   */
  @RateLimitFailClosed()
  @Post(':id/consumer-cancellation/accept')
  @HttpCode(202)
  @RequirePermissions('order.item.cancel')
  acceptConsumerCancellation(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ) {
    return this.review.decideConsumerCancellation(user, id, 'ACCEPT');
  }

  @RateLimitFailClosed()
  @Post(':id/consumer-cancellation/deny')
  @HttpCode(202)
  @RequirePermissions('order.item.cancel')
  denyConsumerCancellation(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ) {
    return this.review.decideConsumerCancellation(user, id, 'DENY');
  }

  // ===== Logistica do pedido de canal ======================================
  //
  // Tudo sob `order.view`: quem opera o balcao precisa ver codigo de coleta e
  // motoboy sem pedir permissao de configuracao a ninguem. Validar codigo
  // tambem e leitura operacional — nao muda o pedido daqui.

  /** Identidade logistica + linha do tempo do pedido de canal. */
  @Get(':id/logistics')
  @RequirePermissions('order.view')
  logistics(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.review.logistics(user, id);
  }

  /** Confere o codigo que o entregador informa na COLETA. */
  @RateLimitFailClosed()
  @Post(':id/validate-pickup-code')
  @HttpCode(200)
  // Era `CANONICAL_DEFAULT_OFF`; conferencia de codigo, inline no provedor,
  // sem efeito local que um replay pudesse duplicar.
  @RequireIdempotency({
    scope: 'channel-order.validate-pickup-code',
    execution: 'domain',
  })
  @RequirePermissions('order.view')
  validatePickupCode(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: ChannelOrderCodeDto,
  ) {
    return this.review.validatePickupCode(user, id, body.code);
  }

  /**
   * Confirma a ENTREGA na porta (apos sucesso o parceiro conclui sozinho).
   *
   * NAO e leitura: o sucesso muda estado NO PARCEIRO — o iFood conclui o
   * pedido. Por isso exige `delivery.deliver` (a MESMA permissao que confirma
   * entrega na Central de Rotas), nunca `order.view`: um perfil
   * somente-leitura — que nao pode nem aceitar o pedido — nao pode
   * conclui-lo no marketplace.
   */
  @RateLimitFailClosed()
  @Post(':id/verify-delivery-code')
  @HttpCode(200)
  // Era `CANONICAL_DEFAULT_OFF`; mesma razao da conferencia de coleta acima.
  @RequireIdempotency({
    scope: 'channel-order.verify-delivery-code',
    execution: 'domain',
  })
  @RequirePermissions('delivery.deliver')
  verifyDeliveryCode(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: ChannelOrderCodeDto,
  ) {
    return this.review.verifyDeliveryCode(user, id, body.code);
  }

  /** Posicao do entregador do parceiro (cache 30s — rate limit do iFood). */
  @Get(':id/tracking')
  @RequirePermissions('order.view')
  tracking(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.review.tracking(user, id);
  }

  private cursorCodec() {
    if (!this.cursors) {
      throw new ServiceUnavailableException({
        code: 'CURSOR_CODEC_UNAVAILABLE',
        message: 'Paginacao por cursor indisponivel.',
      });
    }
    return this.cursors;
  }
}
