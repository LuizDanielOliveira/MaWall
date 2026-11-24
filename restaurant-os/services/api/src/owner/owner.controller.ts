import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Post,
  Query,
  Req,
  Res,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import type { AuthenticatedRequest, JwtPayload } from '../auth/auth.types';
import { CurrentPermissions } from '../auth/decorators/current-permissions.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireIdempotency } from '../domain-events/require-idempotency.decorator';
import { requireIdempotencyKey } from '../domain-events/idempotency-key';
import {
  OwnerHomeQueryDto,
  OwnerPauseDto,
  OwnerReopenDto,
} from './dto/owner.dto';
import { OwnerThrottleFilter, ownerRead } from './owner-http';
import { OwnerReadService } from './owner-read.service';
import {
  OWNER_PAUSE_SCOPE,
  OWNER_REOPEN_SCOPE,
  OwnerWriteService,
} from './owner-write.service';

/**
 * O SERVIDOR DO APP DO DONO (v2): poucas rotas, cada uma com a resposta
 * inteira de uma tela, para o celular abrir com duas chamadas em paralelo.
 *
 * Autoridade (o inventario de rotas crava cada linha):
 *  - `bootstrap` e `home` sao de QUALQUER sessao: o `bootstrap` diz o que a
 *    pessoa pode (`can.*`), e o `home` so carrega cada bloco com a permissao
 *    dele (dinheiro com `report.view`, pedidos com `order.view`, avisos com a
 *    visibilidade da Central, lojas com `settings.view`); sem ela o bloco vem
 *    vazio, nunca com o dado de outro cargo.
 *  - `stores` e `settings.view`, a mesma do `overview` da central por loja.
 *  - Pausar e reabrir sao `branch.manage`, a mesma da pausa da loja publica;
 *    o iFood/99Food canal a canal pede ainda `settings.manage` e a capacidade
 *    do parceiro, cobrados linha a linha no servico (`can.partnerPause`).
 *
 * Leituras com `Cache-Control: private, no-cache`, ETag forte e 304.
 * Escritas com `Idempotency-Key` executada pelo kernel de dominio (a chamada
 * ao parceiro nao cabe numa transacao) e teto de 30 a cada 10 min, com
 * `Retry-After` real na frase do 429.
 */
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('owner')
export class OwnerController {
  constructor(
    private readonly reads: OwnerReadService,
    private readonly writes: OwnerWriteService,
  ) {}

  @Get('bootstrap')
  async bootstrap(
    @CurrentUser() user: JwtPayload,
    @CurrentPermissions() permissions: string[],
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const body = await this.reads.bootstrap(
      user,
      request.authUser ?? null,
      permissions,
    );
    return ownerRead(request, response, body);
  }

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('home')
  async home(
    @CurrentUser() user: JwtPayload,
    @CurrentPermissions() permissions: string[],
    @Query() query: OwnerHomeQueryDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const body = await this.reads.home(user, permissions, query.brandId);
    return ownerRead(request, response, body);
  }

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @RequirePermissions('settings.view')
  @Get('stores')
  async stores(
    @CurrentUser() user: JwtPayload,
    @CurrentPermissions() permissions: string[],
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const body = await this.reads.storesView(user, permissions);
    return ownerRead(request, response, body);
  }

  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  @UseFilters(OwnerThrottleFilter)
  @RequireIdempotency({ scope: OWNER_PAUSE_SCOPE, execution: 'domain' })
  @RequirePermissions('branch.manage')
  @Post('stores/pause')
  @HttpCode(200)
  pause(
    @CurrentUser() user: JwtPayload,
    @CurrentPermissions() permissions: string[],
    @Body() dto: OwnerPauseDto,
    @Headers('idempotency-key') key: string | undefined,
  ) {
    return this.writes.pause(
      user,
      permissions,
      dto,
      requireIdempotencyKey(key),
    );
  }

  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  @UseFilters(OwnerThrottleFilter)
  @RequireIdempotency({ scope: OWNER_REOPEN_SCOPE, execution: 'domain' })
  @RequirePermissions('branch.manage')
  @Post('stores/reopen')
  @HttpCode(200)
  reopen(
    @CurrentUser() user: JwtPayload,
    @CurrentPermissions() permissions: string[],
    @Body() dto: OwnerReopenDto,
    @Headers('idempotency-key') key: string | undefined,
  ) {
    return this.writes.reopen(
      user,
      permissions,
      dto,
      requireIdempotencyKey(key),
    );
  }
}
