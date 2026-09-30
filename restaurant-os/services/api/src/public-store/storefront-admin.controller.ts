import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Put,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { CurrentPermissions } from '../auth/decorators/current-permissions.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import {
  OpeningExceptionDto,
  PauseStorefrontDto,
  ReplaceOpeningHoursDto,
} from './dto/opening-hours.dto';
import { FreeDeliveryDto } from './dto/free-delivery.dto';
import { UpdateStorefrontDto } from './dto/update-storefront.dto';
import { StorefrontAdminService } from './storefront-admin.service';

/**
 * Configuração do link público — lado do dono.
 *
 * `branch.manage` e não `settings.manage`: publicar o cardápio na internet é
 * gerir a identidade pública da filial, não ajustar uma preferência. É também a
 * permissão que já existe com esse nível de privilégio, então não foi preciso
 * semear uma permissão nova em todos os tenants.
 */
@UseGuards(JwtAuthGuard, PermissionGuard)
@RequireTransactionalMutations('storefront-admin')
@Controller('v1/storefront/config')
export class StorefrontAdminController {
  constructor(private readonly storefront: StorefrontAdminService) {}

  @RequirePermissions('branch.manage')
  @Get()
  get(@CurrentUser() user: JwtPayload) {
    return this.storefront.get(user);
  }

  /**
   * Teto apertado: reivindicar endereço é irreversível (o anterior fica
   * reservado para sempre), então tentativa em rajada é sinal de script
   * varrendo nomes disponíveis, não de alguém decidindo.
   */
  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  @RequirePermissions('branch.manage')
  @Put('slug')
  claimSlug(@CurrentUser() user: JwtPayload, @Body('slug') slug: string) {
    return this.storefront.claimSlug(user, slug);
  }

  @RequirePermissions('branch.manage')
  @Put()
  update(
    @CurrentUser() user: JwtPayload,
    @Body() dto: UpdateStorefrontDto,
    @CurrentPermissions() permissions: string[],
  ) {
    return this.storefront.update(user, dto, permissions);
  }

  /**
   * "FRETE GRATIS ACIMA DE X" (Loja App v5, D11): um numero liga/ajusta, `null`
   * desliga. Rota propria porque escreve um `Coupon`, e nao `BranchSettings`
   * — misturar no `PUT` da configuracao faria um salvamento de aviso passar
   * pela tabela de promocoes. Mesma permissao e mesma idempotencia da tela.
   */
  @RequirePermissions('branch.manage')
  @Put('free-delivery')
  setFreeDelivery(
    @CurrentUser() user: JwtPayload,
    @Body() dto: FreeDeliveryDto,
  ) {
    return this.storefront.setFreeDelivery(user, dto.minSubtotalCents);
  }

  /*
   * HORARIO DE FUNCIONAMENTO (C1) — rotas AUTENTICADAS, e nao publicas.
   *
   * Nenhuma delas entra em `EXPECTED_PUBLIC_ROUTES`: todas herdam
   * `JwtAuthGuard` + `PermissionGuard` e exigem `branch.manage`, a mesma
   * permissao do resto desta tela. O lado anonimo desta frente e um so — o
   * `GET /public/v1/s/:slug/status`, que ja existe e nao muda de assinatura.
   */

  @RequirePermissions('branch.manage')
  @Get('opening-hours')
  openingHours(@CurrentUser() user: JwtPayload) {
    return this.storefront.openingHours(user);
  }

  /** A semana INTEIRA de uma vez. Ver `replaceOpeningHours`. */
  @RequirePermissions('branch.manage')
  @Put('opening-hours')
  replaceOpeningHours(
    @CurrentUser() user: JwtPayload,
    @Body() dto: ReplaceOpeningHoursDto,
  ) {
    return this.storefront.replaceOpeningHours(user, dto.windows);
  }

  @RequirePermissions('branch.manage')
  @Put('opening-exceptions')
  upsertOpeningException(
    @CurrentUser() user: JwtPayload,
    @Body() dto: OpeningExceptionDto,
  ) {
    return this.storefront.upsertOpeningException(user, dto);
  }

  @RequirePermissions('branch.manage')
  @Delete('opening-exceptions/:date')
  removeOpeningException(
    @CurrentUser() user: JwtPayload,
    @Param('date') date: string,
  ) {
    return this.storefront.removeOpeningException(user, date);
  }

  /**
   * Pausar e despausar pelo MESMO endpoint (`minutes: 0` despausa).
   *
   * Duas rotas para os dois sentidos abririam a chance de a tela chamar uma e
   * nao a outra, e "pausada para sempre" e o unico estado que este botao nao
   * pode produzir.
   */
  @RequirePermissions('branch.manage')
  @Put('pause')
  pause(@CurrentUser() user: JwtPayload, @Body() dto: PauseStorefrontDto) {
    return this.storefront.pausePublicStore(user, dto.minutes, dto.reason);
  }
}
