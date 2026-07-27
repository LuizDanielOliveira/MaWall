import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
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
  update(@CurrentUser() user: JwtPayload, @Body() dto: UpdateStorefrontDto) {
    return this.storefront.update(user, dto);
  }
}
