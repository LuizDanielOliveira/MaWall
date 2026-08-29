import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Put,
  UseGuards,
} from '@nestjs/common';
import { IsInt, Max, Min } from 'class-validator';
import { MAX_MONEY_INPUT_CENTS } from '@restaurant-os/money-core';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { CatalogChannelPriceService } from './catalog-channel-price.service';

export class SetChannelPriceDto {
  /**
   * Em centavos, como todo dinheiro no sistema.
   *
   * `@Min(0)` e nao `@Min(1)`: zero e um preco DECIDIDO (brinde, item de
   * campanha) e a tabela o distingue de "sem decisao" pela ausencia da linha —
   * quem quer voltar ao preco da casa usa o DELETE, nao o zero. O parceiro
   * recusa item com preco zero na publicacao, e quem avisa disso e o blocker
   * `ZERO_PRICE` do plano de publicacao, com o nome do produto na mao; recusar
   * aqui impediria a casa de registrar uma decisao que ela tomou de verdade.
   */
  @IsInt()
  @Min(0)
  @Max(MAX_MONEY_INPUT_CENTS)
  priceCents!: number;
}

/**
 * Preco do produto NESTE canal.
 *
 * Controlador proprio, fora de `IntegrationsController`, pelo mesmo motivo dos
 * dois vizinhos de catalogo: aquele exige `settings.manage` na CLASSE e
 * `PermissionGuard` resolve por `getAllAndOverride` — permissao de metodo
 * SUBSTITUI a de classe, entao a exigencia de cardapio cairia em silencio.
 *
 * E a permissao certa aqui e de CARDAPIO e nao de configuracao de integracao:
 * o que se decide nestas rotas e o PRECO que o cliente do canal paga. A conexao
 * e so a vitrine onde ele aparece.
 *
 * SEM `@RequireReleaseCapability('INTEGRATION_WRITES_ENABLED')`, e a ausencia e
 * deliberada — mesmo argumento, palavra por palavra, do `CatalogImportController`
 * ao lado: aquela trava governa escrita NO PARCEIRO. Decidir preco de canal nao
 * manda um byte para a loja do cliente; grava uma linha nossa que so vai para o
 * ar na proxima publicacao (essa sim travada pela capability). Amarrar as duas
 * faria a casa que ainda nao habilitou escrita externa ficar sem o unico lugar
 * onde ela pode registrar o preco antes de publicar.
 *
 * SEM `StepUpGuard`, ao contrario dos dois vizinhos, e isso merece o porque:
 * importar e publicar sao operacoes de LOTE e irreversiveis do lado de la (um
 * clique mexe no cardapio inteiro da loja do cliente). Aqui e uma linha por
 * produto, reversivel pelo DELETE ao lado, e escrita so no nosso banco. Exigir
 * segundo fator para ajustar o preco do iFood enquanto `PATCH /products/:id`
 * muda o preco do BALCAO com `product.manage` e nada mais seria incoerente na
 * direcao errada: friccao onde o dinheiro e menor.
 */
@RequireTransactionalMutations('channel-price')
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('channel-prices')
export class ChannelPriceController {
  constructor(private readonly prices: CatalogChannelPriceService) {}

  /**
   * O cardapio com os dois precos lado a lado.
   *
   * Exige as duas leituras porque a resposta CRUZA cardapio e integracao —
   * mesma regra das pre-visualizacoes de importacao e publicacao: quem so pode
   * ver um dos lados nao deveria receber o cruzamento.
   */
  @Get('connections/:publicId')
  @RequirePermissions('product.view', 'settings.view')
  list(@CurrentUser() user: JwtPayload, @Param('publicId') publicId: string) {
    return this.prices.list(user, publicId);
  }

  /**
   * Decide o preco deste produto neste canal (cria ou substitui).
   *
   * PUT e nao POST porque a operacao e idempotente por natureza: o alvo e
   * `(conexao, produto)`, que e exatamente a chave unica da tabela, e repetir a
   * chamada com o mesmo corpo produz o mesmo estado.
   */
  @Put('connections/:publicId/products/:productId')
  @RequirePermissions('menu.manage', 'product.view')
  set(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Param('productId') productId: string,
    @Body() body: SetChannelPriceDto,
  ) {
    return this.prices.set(user, publicId, productId, body);
  }

  /**
   * Apaga a decisao: o canal volta a publicar o preco da casa.
   *
   * DELETE e nao "PUT com zero": ausencia de linha significa "usa o preco da
   * casa" e zero significa "de graca". Ver a doc de `ProductChannelPrice` no
   * schema — a distincao esta gravada la desde o primeiro dia.
   */
  @Delete('connections/:publicId/products/:productId')
  @RequirePermissions('menu.manage', 'product.view')
  clear(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Param('productId') productId: string,
  ) {
    return this.prices.clear(user, publicId, productId);
  }
}
