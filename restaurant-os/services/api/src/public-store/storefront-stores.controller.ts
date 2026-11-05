import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentPermissions } from '../auth/decorators/current-permissions.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireIdempotency } from '../domain-events/require-idempotency.decorator';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import {
  StoresOverviewQueryDto,
  StoresPauseDto,
  StoresSummaryQueryDto,
} from './dto/stores.dto';
import { StorefrontStoresService } from './storefront-stores.service';

/**
 * A central por loja: leituras com `settings.view` (a mesma da prontidao, que
 * tambem nao chama o parceiro para escrever); o valor em dinheiro do dia so
 * sai com `report.view` (a mesma autoridade do extrato) e o repasse somado
 * exige-a; "pausar todas" com `branch.manage`, como a pausa da loja publica.
 */
@UseGuards(JwtAuthGuard, PermissionGuard)
@RequireTransactionalMutations('storefront-stores')
@Controller('v1/storefront/stores')
export class StorefrontStoresController {
  constructor(private readonly stores: StorefrontStoresService) {}

  /** Leituras com piso: a tela rele a cada minuto por aba, e o parceiro tem rate limit por loja. */
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @RequirePermissions('settings.view')
  @Get('overview')
  overview(
    @CurrentUser() user: JwtPayload,
    @CurrentPermissions() permissions: string[],
    @Query() query: StoresOverviewQueryDto,
  ) {
    // O valor do dia e dinheiro: so com `report.view`, e a permissao REAL vem
    // do usuario recarregado (o JwtPayload nao carrega permissoes).
    return this.stores.overview(user, query, {
      seesMoney: permissions.includes('report.view'),
    });
  }

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @RequirePermissions('settings.view')
  @Get('reviews-summary')
  reviewsSummary(
    @CurrentUser() user: JwtPayload,
    @Query() query: StoresSummaryQueryDto,
  ) {
    return this.stores.reviewsSummary(user, query);
  }

  /** Dinheiro: a mesma autoridade do extrato por conexao (`report.view`). */
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @RequirePermissions('report.view')
  @Get('finance-summary')
  financeSummary(
    @CurrentUser() user: JwtPayload,
    @Query() query: StoresSummaryQueryDto,
  ) {
    return this.stores.financeSummary(user, query);
  }

  /**
   * Chamadas inline ao parceiro, uma por loja: `execution: 'domain'` pelo mesmo
   * motivo de fechar o iFood de uma marca (a transacao do recibo nao pode
   * esperar a rede). O que falhou vem na linha da loja, nao no status.
   */
  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  @RequireIdempotency({ scope: 'storefront-stores.pause', execution: 'domain' })
  @RequirePermissions('branch.manage')
  @Post('pause')
  @HttpCode(200)
  pause(@CurrentUser() user: JwtPayload, @Body() dto: StoresPauseDto) {
    return this.stores.pauseAll(user, dto);
  }
}
