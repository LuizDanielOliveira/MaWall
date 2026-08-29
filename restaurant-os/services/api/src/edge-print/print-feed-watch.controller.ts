import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import { PrintFeedHeartbeatDto } from './dto/print-feed-heartbeat.dto';
import { PrintFeedWatchService } from './print-feed-watch.service';

/**
 * O batimento do navegador que consome o feed de impressao automatica.
 *
 * A mesma permissao do feed (`order.view`) governa as duas rotas: quem nao
 * pode ler as comandas candidatas nao pode declarar que as esta imprimindo,
 * nem perguntar quem esta.
 */
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('edge-print/watch')
export class PrintFeedWatchController {
  constructor(private readonly watch: PrintFeedWatchService) {}

  /**
   * Teto generoso: o cliente bate a cada 45 s, e varias abas do mesmo caixa
   * batem em paralelo. O limite existe contra loop enlouquecido, nao contra o
   * uso normal.
   */
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @RequirePermissions('order.view')
  @Post('heartbeat')
  @SkipHttpIdempotency({
    reason: 'READ_ONLY_POST',
    justification:
      'Batimento de vigia: grava apenas uma chave de liveness com TTL, sem estado de dominio. Repetir e o proposito da rota — um recibo devolveria o retrato anterior justamente quando ele mudou.',
  })
  async heartbeat(
    @CurrentUser() user: JwtPayload,
    @Body() dto: PrintFeedHeartbeatDto,
  ) {
    return this.watch.beat({
      tenantId: user.tenantId,
      branchId: this.branchOf(user),
      deviceId: dto.deviceId,
      watchingSinceMs: dto.watchingSinceMs ?? null,
    });
  }

  /**
   * A leitura honesta: quantos aparelhos estao consumindo o feed agora e desde
   * quando ninguem esta. `configured: false` e `error` chegam ao cliente de
   * proposito — "ninguem imprimindo" e "nao consegui perguntar" pedem acoes
   * diferentes de quem opera.
   */
  @RequirePermissions('order.view')
  @Get('status')
  async status(@CurrentUser() user: JwtPayload) {
    return this.watch.status(user.tenantId, this.branchOf(user));
  }

  private branchOf(user: JwtPayload): string {
    if (!user.branchId) {
      throw new BadRequestException('Usuario sem filial ativa');
    }
    return user.branchId;
  }
}
