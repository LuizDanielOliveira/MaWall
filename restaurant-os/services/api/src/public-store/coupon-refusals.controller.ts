import {
  BadRequestException,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import {
  CouponRefusalCountsService,
  MAX_REFUSAL_DAYS,
} from './coupon-refusal-counts.service';

/**
 * "POR QUE O CUPOM NAO PEGOU?" — lado do dono (contrato c4 da onda R1).
 *
 * Mesmo prefixo e mesma permissao da administracao de cupons
 * (`coupons-admin.controller.ts`, `branch.manage`), mas mora AQUI porque o
 * contador e o da loja (`QUOTE_QUOTA_STORE`, no modulo da loja publica) — e o
 * modulo de cupons nao pode importar o da loja sem criar um ciclo. So leitura:
 * nada aqui escreve, e a resposta e uma contagem por motivo, sem cliente.
 */
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('v1/storefront/coupons')
export class CouponRefusalsController {
  constructor(private readonly counts: CouponRefusalCountsService) {}

  @RequirePermissions('branch.manage')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @Get(':id/refusals')
  refusals(
    @CurrentUser() user: JwtPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query('days') rawDays?: string,
  ) {
    if (!user.branchId) throw new BadRequestException('Selecione uma filial');
    const days =
      rawDays === undefined || rawDays === ''
        ? MAX_REFUSAL_DAYS
        : Number(rawDays);
    if (!Number.isInteger(days) || days < 1 || days > MAX_REFUSAL_DAYS) {
      throw new BadRequestException(
        `days deve ser um inteiro de 1 a ${MAX_REFUSAL_DAYS}`,
      );
    }
    return this.counts.refusals(
      { tenantId: user.tenantId, branchId: user.branchId },
      id,
      days,
    );
  }
}
