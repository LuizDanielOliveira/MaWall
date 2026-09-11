import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';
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
import { RequireIdempotency } from '../domain-events/require-idempotency.decorator';
import { CatalogPublicationService } from './catalog-publication.service';

export class PublishCatalogDto {
  /** O `publicId` da conexao, digitado. Prova que o alvo e este e nao outro. */
  @IsString()
  @MinLength(1)
  @MaxLength(191)
  confirm!: string;

  @IsString()
  @MinLength(12)
  @MaxLength(500)
  reason!: string;

  /** Assinatura devolvida pelo preview: prova O QUE foi confirmado. */
  @IsString()
  @Matches(/^[a-f0-9]{64}$/)
  planFingerprint!: string;
}

/**
 * Publicacao de cardapio no canal.
 *
 * Fora de `IntegrationsController` pelo mesmo motivo de
 * `ChannelOrdersController`: aquele controlador exige `settings.manage` na
 * CLASSE, e `PermissionGuard` resolve por `getAllAndOverride` — permissao
 * declarada no metodo SUBSTITUI a da classe, entao `settings.manage` cairia em
 * silencio. Declarar as duas no metodo faria a classe mentir sobre o proprio
 * contrato.
 *
 * E a permissao certa aqui nao e de configuracao: publicar muda o PRECO e a
 * DISPONIBILIDADE que o cliente ve. Isso e autoridade de cardapio; a conexao e
 * so o cano.
 */
@RequireTransactionalMutations('catalog-publication')
@RequireReleaseCapability('INTEGRATION_WRITES_ENABLED')
@UseGuards(JwtAuthGuard, PermissionGuard, ReleaseCapabilityGuard)
@Controller('catalog-publication')
export class CatalogPublicationController {
  constructor(private readonly publication: CatalogPublicationService) {}

  /**
   * Pre-visualizacao: leitura pura.
   *
   * Exige as duas leituras porque a resposta CRUZA cardapio e integracao — quem
   * so pode ver um dos lados nao deveria receber o cruzamento.
   */
  @Get('connections/:publicId/preview')
  @RequirePermissions('product.view', 'settings.view')
  preview(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ) {
    return this.publication.preview(user, publicId);
  }

  /**
   * `@HttpCode(200)`: o default do Nest para POST e 201, e aqui nada e criado
   * localmente — o que volta e o relatorio do que aconteceu no parceiro.
   *
   * `StepUpGuard` no metodo e nao na classe: cobrar segundo fator para VER o
   * impacto empurraria o operador a publicar sem olhar.
   */
  @Post('connections/:publicId/publish')
  @HttpCode(200)
  // Era `CANONICAL_DEFAULT_OFF`: com INTEGRATION_WRITES_ENABLED ligado (a
  // homologacao do iFood, 10/09/2026) o interceptor respondia 500 por
  // construcao e o catalogo nunca chegava ao parceiro. REQUIRED com
  // `execution: 'domain'` porque a publicacao sao N chamadas ao provedor e
  // nao pode rodar dentro da transacao do recibo HTTP; a identidade e do
  // plano: uma segunda publicacao identica re-le o parceiro e vira UNCHANGED.
  @RequireIdempotency({
    scope: 'catalog-publication.publish',
    execution: 'domain',
  })
  @RequirePermissions('menu.manage', 'product.view')
  @UseGuards(StepUpGuard)
  publish(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Body() body: PublishCatalogDto,
  ) {
    return this.publication.publish(user, publicId, body);
  }
}
