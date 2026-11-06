import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireIdempotency } from '../domain-events/require-idempotency.decorator';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { BrandSeparationService } from './brand-separation.service';
import { SeparateBrandDto } from './dto/brand-separation.dto';
import { BrandPauseDto } from './dto/stores.dto';
import {
  CreateStorefrontBrandDto,
  UpdateStorefrontBrandDto,
} from './dto/storefront-brand.dto';
import { StorefrontBrandsService } from './storefront-brands.service';

/** `branch.manage`, como o resto da aba "Loja publica": marca e identidade publica. */
@UseGuards(JwtAuthGuard, PermissionGuard)
@RequireTransactionalMutations('storefront-brands')
@Controller('v1/storefront/brands')
export class StorefrontBrandsController {
  constructor(
    private readonly brands: StorefrontBrandsService,
    private readonly separation: BrandSeparationService,
  ) {}

  @RequirePermissions('branch.manage')
  @Get()
  list(@CurrentUser() user: JwtPayload) {
    return this.brands.list(user);
  }

  // Cada tentativa reivindica um endereco publico: rajada e varredura de nomes.
  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  @RequirePermissions('branch.manage')
  @Post()
  create(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateStorefrontBrandDto,
  ) {
    return this.brands.create(user, dto);
  }

  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  @RequirePermissions('branch.manage')
  @Patch(':id')
  update(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateStorefrontBrandDto,
  ) {
    return this.brands.update(user, id, dto);
  }

  /** O que separar esta marca faria: leitura, para a tela mostrar antes. */
  @RequirePermissions('branch.manage')
  @Get(':id/separation')
  separationPreview(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.separation.preview(user, id);
  }

  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  @RequirePermissions('branch.manage')
  @Post(':id/separation')
  @HttpCode(200)
  separate(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: SeparateBrandDto,
  ) {
    return this.separation.separate(user, id, dto);
  }

  /*
   * FECHAR E REABRIR O IFOOD DA MARCA: rotas proprias, fora do recibo da classe.
   *
   * `@RequireTransactionalMutations` abre uma transacao com teto de 30 s em volta
   * do handler. Sao chamadas inline ao provedor, uma por loja, e nao podem
   * segurar essa transacao esperando a rede: com o iFood lento ela estourava, a
   * marca voltava a ficar ligada, a auditoria sumia e a pausa de 7 dias ficava
   * la. Por isso `execution: 'domain'`, a politica de metodo que vence o lote da
   * classe, e a marca ja esta gravada (pelo PATCH) quando a rede entra em jogo.
   * A recusa do parceiro vem na linha da loja, nao no status.
   */
  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  @RequireIdempotency({
    scope: 'storefront-brand.partner-stores-close',
    execution: 'domain',
  })
  @RequirePermissions('branch.manage')
  @Post(':id/partner-stores/close')
  @HttpCode(200)
  closePartnerStores(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.brands.closePartnerStores(user, id);
  }

  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  @RequireIdempotency({
    scope: 'storefront-brand.partner-stores-reopen',
    execution: 'domain',
  })
  @RequirePermissions('branch.manage')
  @Post(':id/partner-stores/reopen')
  @HttpCode(200)
  reopenPartnerStores(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ) {
    return this.brands.reopenPartnerStores(user, id);
  }

  /** "Volto em 40 min" so nesta marca: loja publica e iFood dela; 0 min reabre. */
  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  @RequireIdempotency({ scope: 'storefront-brand.pause', execution: 'domain' })
  @RequirePermissions('branch.manage')
  @Post(':id/pause')
  @HttpCode(200)
  pause(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: BrandPauseDto,
  ) {
    return this.brands.pauseBrand(user, id, dto);
  }
}
