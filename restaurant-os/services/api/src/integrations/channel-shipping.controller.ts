import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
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
import { ChannelShippingService } from './channel-shipping.service';

export class CreateShippingQuoteDto {
  @IsString()
  @MinLength(1)
  @MaxLength(191)
  deliveryOrderId!: string;
}

export class CreateShippingRequestDto {
  @IsString()
  @MinLength(1)
  @MaxLength(191)
  deliveryOrderId!: string;

  /**
   * A cotacao que a TELA mostrou. O servidor compara com a gravada e recusa
   * quando divergem: sem isso, a casa contrataria um frete cujo valor o
   * operador nunca viu.
   */
  @IsString()
  @MinLength(1)
  @MaxLength(191)
  quoteId!: string;
}

/**
 * O endereco ESTRUTURADO que o parceiro exige para criar o pedido dele.
 *
 * Todo campo e opcional AQUI de proposito: quem decide o que e obrigatorio e o
 * servico (`collectExternalOrderGaps`), que sabe o que ja veio da entrega e o
 * que ja estava gravado. Marcar obrigatorio no DTO devolveria um 400 generico
 * do class-validator no lugar do 409 com a LISTA de campos que a tela usa para
 * abrir o formulario no lugar certo.
 *
 * Salvar parcialmente e o caso NORMAL: o operador preenche o CEP, salva, e a
 * tela recalcula o que ainda falta.
 */
export class SaveShippingExternalOrderDto {
  @IsOptional()
  @IsString()
  @MaxLength(191)
  street?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  number?: string;

  @IsOptional()
  @IsString()
  @MaxLength(191)
  complement?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  district?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  city?: string;

  @IsOptional()
  @IsString()
  @MaxLength(8)
  state?: string;

  @IsOptional()
  @IsString()
  @MaxLength(16)
  postalCode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  phone?: string;
}

/**
 * Sob Demanda: entregador do parceiro para uma entrega nossa.
 *
 * ESCRITA exige `delivery.manage` — contratar/cancelar logistica de terceiro
 * custa dinheiro da casa e mexe com a entrega de um cliente real. E diferente
 * de `delivery.dispatch`, que e de quem opera a frota PROPRIA.
 *
 * LEITURA e `delivery.view`: quem acompanha a Central de Rotas precisa ver o
 * estado do entregador do parceiro sem poder contratar outro.
 */
@RequireTransactionalMutations('channel-shipping')
@RequireReleaseCapability('INTEGRATION_WRITES_ENABLED')
@UseGuards(JwtAuthGuard, PermissionGuard, ReleaseCapabilityGuard)
@Controller('channel-shipping')
export class ChannelShippingController {
  constructor(private readonly shipping: ChannelShippingService) {}

  /** Cotacao (preco + ETA) ANTES de confirmar. Nao chama entregador. */
  @Post('quotes')
  @HttpCode(200)
  @RequirePermissions('delivery.manage')
  quote(@CurrentUser() user: JwtPayload, @Body() body: CreateShippingQuoteDto) {
    return this.shipping.quote(user, { deliveryOrderId: body.deliveryOrderId });
  }

  /** Chama o entregador com a cotacao gravada. 202 do parceiro => REQUESTED. */
  @Post('requests')
  @HttpCode(200)
  // Era `CANONICAL_DEFAULT_OFF` (500 com INTEGRATION_WRITES_ENABLED ligado).
  // `execution: 'domain'`: a contratacao e uma chamada inline ao provedor e a
  // cotacao gravada e quem da identidade ao pedido de entregador.
  @RequireIdempotency({
    scope: 'channel-shipping.request',
    execution: 'domain',
  })
  @RequirePermissions('delivery.manage')
  request(
    @CurrentUser() user: JwtPayload,
    @Body() body: CreateShippingRequestDto,
  ) {
    return this.shipping.request(user, {
      deliveryOrderId: body.deliveryOrderId,
      quoteId: body.quoteId,
    });
  }

  /** Cancela SO o entregador; a entrega continua na Central de Rotas. */
  @Delete('requests/:id')
  @HttpCode(200)
  // Era `CANONICAL_DEFAULT_OFF`; mesma razao da contratacao acima.
  @RequireIdempotency({
    scope: 'channel-shipping.cancel',
    execution: 'domain',
  })
  @RequirePermissions('delivery.manage')
  cancel(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Query('reason') reason?: string,
  ) {
    return this.shipping.cancel(user, id, reason);
  }

  /** Estado atual + rastreio + score do Safe Delivery quando houver. */
  @Get('requests/:deliveryOrderId')
  @RequirePermissions('delivery.view')
  state(
    @CurrentUser() user: JwtPayload,
    @Param('deliveryOrderId') deliveryOrderId: string,
  ) {
    return this.shipping.state(user, deliveryOrderId);
  }

  /**
   * O que falta para REGISTRAR o pedido no parceiro (entrega que nasceu aqui).
   *
   * LEITURA (`delivery.view`): quem acompanha precisa enxergar o buraco. Ela e
   * separada do confirmar de proposito — descobrir que falta o CEP so depois de
   * cotar queima a cotacao, que vale minutos, com o cliente na linha.
   */
  @Get('external-order/:deliveryOrderId')
  @RequirePermissions('delivery.view')
  externalOrder(
    @CurrentUser() user: JwtPayload,
    @Param('deliveryOrderId') deliveryOrderId: string,
  ) {
    return this.shipping.externalOrder(user, deliveryOrderId);
  }

  /**
   * Grava o endereco estruturado que o dono completou na tela.
   *
   * ESCRITA e `delivery.manage`, a mesma de contratar: este dado vira o pedido
   * que o parceiro cria e o endereco para onde o entregador vai. PUT porque o
   * corpo e o estado inteiro do rascunho — reenviar o mesmo corpo nao muda
   * nada, que e o que se espera de um formulario salvo duas vezes por um duplo
   * clique.
   */
  @Put('external-order/:deliveryOrderId')
  @HttpCode(200)
  @RequirePermissions('delivery.manage')
  saveExternalOrder(
    @CurrentUser() user: JwtPayload,
    @Param('deliveryOrderId') deliveryOrderId: string,
    @Body() body: SaveShippingExternalOrderDto,
  ) {
    return this.shipping.saveExternalOrder(user, deliveryOrderId, body);
  }
}
