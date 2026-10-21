import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { IsOptional, IsString, Matches } from 'class-validator';
import type { AuthenticatedRequest, JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import {
  ReleaseCapabilityGuard,
  RequireReleaseCapability,
} from '../config/release-capability.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import { ChannelFinanceService } from './channel-finance.service';

export class FinanceRangeDto {
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  beginDate!: string;

  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  endDate!: string;
}

export class FinanceRangeQueryDto {
  @IsOptional()
  @IsString()
  beginDate?: string;

  @IsOptional()
  @IsString()
  endDate?: string;

  @IsOptional()
  @IsString()
  refresh?: string;
}

const refreshFlag = (value?: string) => value === '1' || value === 'true';

/** Redact after the shared service cache; never mutate its partner snapshot. */
function authorizedDownload<T extends { downloadPath: string | null }>(
  file: T,
  request: AuthenticatedRequest,
) {
  const permissions = request.authUser?.permissions ?? [];
  const canExport =
    permissions.includes('report.view') &&
    permissions.includes('report.export');
  return {
    ...file,
    downloadAvailable: Boolean(file.downloadPath),
    downloadPath: canExport ? file.downloadPath : null,
  };
}

/**
 * Financeiro do canal lido do PARCEIRO (Financial v3), por conexao.
 *
 * Leituras em `report.view`: e relatorio financeiro, nao configuracao. O
 * unico POST (conciliacao sob demanda) pede ao parceiro que gere um arquivo
 * — nao move dinheiro nem muda a conexao — e fica em `settings.manage`
 * porque consome cota e gera artefato do lado de la.
 *
 * `INTEGRATION_WRITES_ENABLED` SAIU DA CLASSE EM 29/08/2026, e o motivo e o
 * mesmo que `catalog-import.controller.ts` ja escreveu: aquela trava governa
 * ESCRITA NO PARCEIRO. Na classe ela trancava os oito GETs de relatorio junto
 * com o unico POST — e a capability nasce `false`
 * (`config/release-capabilities.ts`, `INTEGRATION_WRITES_ENABLED` exige ainda
 * `INTEGRATION_SYNC_ENABLED='true'`), entao o painel financeiro respondia 404
 * em qualquer ambiente sem escrita de integracao ligada. Isso e bloqueante da
 * homologacao do modulo Financial: a reuniao com o analista e feita PELA TELA,
 * e a tela e leitura. Ler venda, evento, repasse e conciliacao do parceiro nao
 * escreve um byte na loja do cliente.
 *
 * A exigencia continua inteira onde ela e verdadeira: no POST de conciliacao
 * sob demanda, que cria artefato do lado de la e consome cota. Padrao vizinho:
 * `webhooks/webhook-endpoints.controller.ts` — guard e decorator JUNTOS no
 * metodo. Os dois andam colados porque `ReleaseCapabilityGuard` falha FECHADO
 * (rota sob o guard sem `@RequireReleaseCapability` responde 404); deixar o
 * guard na classe e mover so o decorator teria apagado os GETs de vez.
 */
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('integrations')
@RequireTransactionalMutations('channel-finance')
export class ChannelFinanceController {
  constructor(private readonly finance: ChannelFinanceService) {}

  /** Vendas do parceiro (janela <= 8 dias) cruzadas com os nossos vinculos. */
  @Get('connections/:publicId/finance/sales')
  @RequirePermissions('report.view')
  sales(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Query() query: FinanceRangeQueryDto,
  ) {
    return this.finance.sales(user, publicId, {
      beginDate: query.beginDate,
      endDate: query.endDate,
      refresh: refreshFlag(query.refresh),
    });
  }

  /** Eventos financeiros (janela <= 33 dias) com data esperada de repasse. */
  @Get('connections/:publicId/finance/events')
  @RequirePermissions('report.view')
  events(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Query() query: FinanceRangeQueryDto,
  ) {
    return this.finance.events(user, publicId, {
      beginDate: query.beginDate,
      endDate: query.endDate,
      refresh: refreshFlag(query.refresh),
    });
  }

  @Get('connections/:publicId/finance/settlements')
  @RequirePermissions('report.view')
  settlements(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Query() query: FinanceRangeQueryDto,
  ) {
    return this.finance.settlements(user, publicId, {
      beginDate: query.beginDate,
      endDate: query.endDate,
      refresh: refreshFlag(query.refresh),
    });
  }

  @Get('connections/:publicId/finance/anticipations')
  @RequirePermissions('report.view')
  anticipations(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Query() query: FinanceRangeQueryDto,
  ) {
    return this.finance.anticipations(user, publicId, {
      beginDate: query.beginDate,
      endDate: query.endDate,
      refresh: refreshFlag(query.refresh),
    });
  }

  /** Arquivo mensal de conciliacao (CSV.gz do parceiro) ja resumido. */
  @Get('connections/:publicId/finance/reconciliation')
  @RequirePermissions('report.view')
  @Header('Cache-Control', 'no-store')
  async reconciliation(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Req() request: AuthenticatedRequest,
    @Query('competence') competence?: string,
    @Query('refresh') refresh?: string,
  ) {
    const result = await this.finance.reconciliation(user, publicId, {
      competence,
      refresh: refreshFlag(refresh),
    });
    return 'unavailable' in result
      ? result
      : { ...result, file: authorizedDownload(result.file, request) };
  }

  /**
   * Pede a conciliacao sob demanda de um periodo. Idempotente do lado do
   * parceiro (409 reaproveita o pedido), entao fora da idempotencia HTTP.
   */
  @Post('connections/:publicId/finance/reconciliation/on-demand')
  @HttpCode(202)
  @Header('Cache-Control', 'no-store')
  @RequirePermissions('settings.manage')
  @RequireReleaseCapability('INTEGRATION_WRITES_ENABLED')
  @UseGuards(ReleaseCapabilityGuard)
  @SkipHttpIdempotency({
    reason: 'PROVIDER_CONVERGENCE',
    justification:
      'Pedido de conciliacao sob demanda: o parceiro deduplica por periodo (409 reaproveita o requestId) e a resposta e uma leitura; repetir converge para o mesmo arquivo.',
  })
  async requestOnDemand(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Body() body: FinanceRangeDto,
    @Req() request: AuthenticatedRequest,
  ) {
    const result = await this.finance.requestOnDemand(user, publicId, body);
    return 'unavailable' in result
      ? result
      : authorizedDownload(result, request);
  }

  /**
   * Pedidos sob demanda PERSISTIDOS desta conexao (os 20 mais recentes). E o
   * que a tela lista e sonda com backoff ate o `downloadPath` existir — o
   * requestId deixa de morrer junto com a aba do navegador.
   */
  @Get('connections/:publicId/finance/reconciliation/on-demand')
  @RequirePermissions('report.view')
  @Header('Cache-Control', 'no-store')
  async listOnDemand(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    const result = await this.finance.listOnDemand(user, publicId);
    return {
      ...result,
      items: result.items.map((item) => authorizedDownload(item, request)),
    };
  }

  @Get('connections/:publicId/finance/reconciliation/on-demand/:requestId')
  @RequirePermissions('report.view')
  @Header('Cache-Control', 'no-store')
  async onDemandStatus(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Param('requestId') requestId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    const result = await this.finance.onDemandStatus(user, publicId, requestId);
    return 'unavailable' in result
      ? result
      : authorizedDownload(result, request);
  }

  /** Exportacao CSV (nossa) das vendas do periodo, com a nossa conta ao lado. */
  @Get('connections/:publicId/finance/sales.csv')
  @RequirePermissions('report.view', 'report.export')
  @Header('Cache-Control', 'no-store')
  async exportSales(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Query() query: FinanceRangeQueryDto,
    @Res() response: Response,
  ) {
    const result = await this.finance.exportSalesCsv(user, publicId, {
      beginDate: query.beginDate,
      endDate: query.endDate,
    });
    if ('unavailable' in result) {
      response.status(200).json(result);
      return;
    }
    response
      .status(200)
      .setHeader('Content-Type', 'text/csv; charset=utf-8')
      .setHeader(
        'Content-Disposition',
        `attachment; filename="${result.filename}"`,
      )
      .send(result.csv);
  }
}
