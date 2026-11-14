import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { MAX_MONEY_INPUT_CENTS } from '@restaurant-os/money-core';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { StepUpGuard } from '../auth/guards/step-up.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import {
  ReleaseCapabilityGuard,
  RequireReleaseCapability,
} from '../config/release-capability.guard';
import {
  IntegrationProductLinksService,
  PRODUCT_LINK_BATCH_MAX,
  PRODUCT_LINK_CODE_MAX,
  PRODUCT_LINK_NAME_MAX,
  PRODUCT_LINK_REASON_MAX,
  PRODUCT_LINK_REASON_MIN,
} from './integration-product-links.service';

export class ProductLinkDto {
  @IsString()
  @MinLength(1)
  @MaxLength(191)
  productId!: string;

  /** Nome do item como aparece no cardapio do iFood. */
  @IsString()
  @MinLength(1)
  @MaxLength(PRODUCT_LINK_NAME_MAX)
  partnerName!: string;

  /** "Codigo PDV" do item no iFood, quando o restaurante preencheu. */
  @IsOptional()
  @IsString()
  @MaxLength(PRODUCT_LINK_CODE_MAX)
  partnerCode?: string | null;
}

export class SaveProductLinksDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(PRODUCT_LINK_BATCH_MAX)
  @ValidateNested({ each: true })
  @Type(() => ProductLinkDto)
  links!: ProductLinkDto[];

  @IsString()
  @MinLength(PRODUCT_LINK_REASON_MIN)
  @MaxLength(PRODUCT_LINK_REASON_MAX)
  reason!: string;

  /** Item retido que este vinculo precisa resolver (um vinculo por vez). */
  @IsOptional()
  @IsString()
  @MaxLength(191)
  issueId?: string;
}

/**
 * "Criar produto e vincular" um item retido. O nome e o codigo do item NAO
 * vem do cliente: o servidor le da pendencia, para o vinculo cobrir
 * exatamente o item que reteve o pedido.
 */
export class CreateProductFromHeldDto {
  @IsString()
  @MinLength(1)
  @MaxLength(191)
  issueId!: string;

  /** Categoria da marca da conexao, da lista `categories` da tela. */
  @IsString()
  @MinLength(1)
  @MaxLength(191)
  categoryId!: string;

  @IsInt()
  @Min(0)
  @Max(MAX_MONEY_INPUT_CENTS)
  priceCents!: number;

  @IsString()
  @MinLength(PRODUCT_LINK_REASON_MIN)
  @MaxLength(PRODUCT_LINK_REASON_MAX)
  reason!: string;
}

export class UnlinkProductDto {
  @IsString()
  @MinLength(PRODUCT_LINK_REASON_MIN)
  @MaxLength(PRODUCT_LINK_REASON_MAX)
  reason!: string;
}

/**
 * Vinculo item do iFood -> produto daqui, no piloto de pedidos.
 *
 * Mesmo gate do piloto (`IFOOD_ORDERS_ENABLED`, que o guard tambem aceita com
 * `INTEGRATION_WRITES_ENABLED`) e mesma autoridade de quem configura a
 * integracao (`settings.manage`). Gravar e desfazer pedem MFA recente: mudar
 * um vinculo muda qual produto sai na comanda e na conta do pedido do iFood.
 *
 * Fora de `IntegrationsController` porque la as rotas de mapeamento seguem o
 * pacote amplo (`INTEGRATION_WRITES_ENABLED`) e este controlador inteiro e do
 * piloto. O motivo esta em `integration-product-links.service.ts`.
 */
@RequireReleaseCapability('IFOOD_ORDERS_ENABLED')
@UseGuards(JwtAuthGuard, PermissionGuard, ReleaseCapabilityGuard)
@RequirePermissions('settings.manage')
@Controller('integrations')
@RequireTransactionalMutations('integration-product-links')
export class IntegrationProductLinksController {
  constructor(private readonly links: IntegrationProductLinksService) {}

  @Get('connections/:publicId/product-links')
  list(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Query('search') search?: string,
  ) {
    return this.links.list(user, publicId, search ?? '');
  }

  @Put('connections/:publicId/product-links')
  @HttpCode(200)
  @UseGuards(StepUpGuard)
  save(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Body() body: SaveProductLinksDto,
  ) {
    return this.links.save(user, publicId, {
      links: body.links,
      reason: body.reason,
      issueId: body.issueId,
    });
  }

  /**
   * Item retido sem produto aqui (promocao, bebida que so existe no iFood):
   * cria o produto com o nome exato do iFood na categoria da marca e ja
   * vincula. Cadastrar produto pede `product.manage` alem de `settings.manage`
   * (o guard exige TODAS). O recibo `http` da classe faz do produto e do
   * vinculo uma transacao so: se o vinculo falhar, o produto nao fica.
   */
  @Post('connections/:publicId/product-links/create-from-held')
  @HttpCode(200)
  @UseGuards(StepUpGuard)
  @RequirePermissions('settings.manage', 'product.manage')
  createFromHeld(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Body() body: CreateProductFromHeldDto,
  ) {
    return this.links.createFromHeld(user, publicId, {
      issueId: body.issueId,
      categoryId: body.categoryId,
      priceCents: body.priceCents,
      reason: body.reason,
    });
  }

  @Post('connections/:publicId/product-links/:productId/unlink')
  @HttpCode(200)
  @UseGuards(StepUpGuard)
  unlink(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Param('productId') productId: string,
    @Body() body: UnlinkProductDto,
  ) {
    return this.links.unlink(user, publicId, productId, body.reason);
  }
}
