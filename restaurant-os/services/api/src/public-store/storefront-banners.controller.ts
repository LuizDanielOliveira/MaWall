import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import {
  CreateStorefrontBannerDto,
  ReorderVitrineItemsDto,
  UpdateStorefrontBannerDto,
} from './dto/storefront-vitrine-item.dto';
import { StorefrontBannersService } from './storefront-banners.service';

/**
 * Banners da vitrine (Loja App v5, §2.3) — lado do dono.
 *
 * `branch.manage`, como o resto da aba "Loja publica": um banner e identidade
 * publica da filial. `@RequireTransactionalMutations` cobre as quatro
 * mutacoes — cada uma exige `Idempotency-Key` e ganha recibo, porque o duplo
 * clique do dono nao pode virar dois cartoes iguais no carrossel. Nenhuma rota
 * daqui e anonima: quem le a vitrine e o `GET /public/v1/s/:slug`.
 */
@UseGuards(JwtAuthGuard, PermissionGuard)
@RequireTransactionalMutations('storefront-banners')
@Controller('v1/storefront/banners')
export class StorefrontBannersController {
  constructor(private readonly banners: StorefrontBannersService) {}

  @RequirePermissions('branch.manage')
  @Get()
  list(@CurrentUser() user: JwtPayload) {
    return this.banners.list(user);
  }

  @RequirePermissions('branch.manage')
  @Post()
  create(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateStorefrontBannerDto,
  ) {
    return this.banners.create(user, dto);
  }

  /** A ordem inteira de uma vez (`{ ids }`). ANTES de `:id` por clareza. */
  @RequirePermissions('branch.manage')
  @Put('order')
  reorder(
    @CurrentUser() user: JwtPayload,
    @Body() dto: ReorderVitrineItemsDto,
  ) {
    return this.banners.reorder(user, dto.ids);
  }

  @RequirePermissions('branch.manage')
  @Patch(':id')
  update(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateStorefrontBannerDto,
  ) {
    return this.banners.update(user, id, dto);
  }

  @RequirePermissions('branch.manage')
  @Delete(':id')
  remove(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.banners.remove(user, id);
  }
}
