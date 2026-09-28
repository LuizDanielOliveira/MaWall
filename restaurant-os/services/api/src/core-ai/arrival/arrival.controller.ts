import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { JwtPayload } from '../../auth/auth.types';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import {
  ReleaseCapabilityGuard,
  RequireReleaseCapability,
} from '../../config/release-capability.guard';
import { RequireIdempotency } from '../../domain-events/require-idempotency.decorator';
import { ArrivalOutcomeService } from './arrival-outcome.service';
import { ArrivalService } from './arrival.service';
import { SinapseDecisionActionDto } from './arrival.dto';
import {
  ArrivalConfigService,
  UpdateSinapseArrivalConfigDto,
  parseConfigIfMatch,
} from './arrival-config';
import {
  ArrivalQualityConfigService,
  CreateSinapsePackagingDto,
  CreateSinapseQualityRuleDto,
  UpdateSinapsePackagingDto,
  UpdateSinapseQualityRuleDto,
} from './arrival-quality-config';

/**
 * SINAPSE CHEGADA — rotas. Duas leituras e uma acao do operador, sob a mesma
 * capability do modulo de entregas (`DELIVERY_ENABLED`): sem entregas nao ha
 * corrida para planejar, e a dica da cozinha e derivada do plano de entregas.
 *
 * Nenhuma rota aqui despacha, atribui ou muda uma entrega. A unica escrita e
 * o registro do que o operador fez com a sugestao — e mesmo essa e sobre o
 * registro da decisao, nao sobre a corrida.
 *
 * Permissoes: ler a doca e `delivery.view` (como o mapa); registrar a acao
 * sobre a sugestao e `delivery.dispatch` (quem pode despachar e quem responde
 * pela decisao de sair ou esperar); a dica da cozinha e `kitchen.queue.view`,
 * a mesma da fila do KDS.
 *
 * Idempotencia: o POST e REQUIRED com `execution: 'http'` — escreve so no
 * nosso banco e o recibo devolve a mesma resposta a uma retentativa da rede.
 * A acao em si e naturalmente idempotente (repetir ACCEPTED nao muda nada),
 * mas o inventario exige que toda mutacao declare sua politica, e o recibo e
 * o que garante que um duplo clique nao grava duas trilhas.
 *
 * CONFIGURACAO DA FILIAL (8.3): ler e `delivery.view` (a doca e a cozinha
 * precisam saber o modo); mudar e `delivery.config.manage`, com `If-Match`
 * da revisao (428 sem ele, 412 velho), idempotencia REQUIRED e trilha de
 * auditoria na mesma transacao. Nenhuma rota de configuracao liga entrega,
 * preco, promessa ou dinheiro.
 *
 * QUALIDADE (8.5): embalagens e regras por categoria/produto. Ler e
 * `delivery.view`; criar (POST) e mudar/desativar (PUT com `If-Match` da
 * revisao da linha) e `delivery.config.manage`, idempotencia REQUIRED e
 * trilha na mesma transacao. Sem DELETE: desativar e o caminho.
 *
 * RESULTADOS (8.8): o resumo das sugestoes de saida da filial e
 * `delivery.view` e so agregados (quantas, o que foi seguido, erros por base,
 * cobertura do P80) — nenhuma linha, nenhuma economia afirmada. O instantaneo
 * da doca nunca le resultados.
 */
@RequireReleaseCapability('DELIVERY_ENABLED')
@UseGuards(JwtAuthGuard, PermissionGuard, ReleaseCapabilityGuard)
@Controller()
export class ArrivalController {
  constructor(
    private readonly arrival: ArrivalService,
    private readonly arrivalConfig: ArrivalConfigService,
    private readonly qualityConfig: ArrivalQualityConfigService,
    private readonly outcomes: ArrivalOutcomeService,
  ) {}

  @RequirePermissions('delivery.view')
  @Get('delivery/sinapse/config')
  config(@CurrentUser() user: JwtPayload) {
    return this.arrivalConfig.read(user.tenantId, this.branch(user));
  }

  @RequirePermissions('delivery.config.manage')
  @RequireIdempotency({
    scope: 'sinapse.arrival.config',
    receiptVersion: 1,
    execution: 'http',
  })
  @Put('delivery/sinapse/config')
  updateConfig(
    @CurrentUser() user: JwtPayload,
    @Body() dto: UpdateSinapseArrivalConfigDto,
    @Headers('if-match') ifMatch?: string,
  ) {
    return this.arrivalConfig.update(
      user.tenantId,
      this.branch(user),
      parseConfigIfMatch(ifMatch),
      dto,
      user.sub,
    );
  }

  @RequirePermissions('delivery.view')
  @Get('delivery/sinapse/quality')
  quality(@CurrentUser() user: JwtPayload) {
    return this.qualityConfig.read(user.tenantId, this.branch(user));
  }

  @RequirePermissions('delivery.config.manage')
  @RequireIdempotency({
    scope: 'sinapse.quality.packaging.create',
    receiptVersion: 1,
    execution: 'http',
  })
  @Post('delivery/sinapse/quality/packaging')
  createPackaging(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateSinapsePackagingDto,
  ) {
    return this.qualityConfig.createPackaging(
      user.tenantId,
      this.branch(user),
      dto,
      user.sub,
    );
  }

  @RequirePermissions('delivery.config.manage')
  @RequireIdempotency({
    scope: 'sinapse.quality.packaging.update',
    receiptVersion: 1,
    execution: 'http',
  })
  @Put('delivery/sinapse/quality/packaging/:id')
  updatePackaging(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateSinapsePackagingDto,
    @Headers('if-match') ifMatch?: string,
  ) {
    return this.qualityConfig.updatePackaging(
      user.tenantId,
      this.branch(user),
      id,
      parseConfigIfMatch(ifMatch),
      dto,
      user.sub,
    );
  }

  @RequirePermissions('delivery.config.manage')
  @RequireIdempotency({
    scope: 'sinapse.quality.rule.create',
    receiptVersion: 1,
    execution: 'http',
  })
  @Post('delivery/sinapse/quality/rules')
  createRule(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateSinapseQualityRuleDto,
  ) {
    return this.qualityConfig.createRule(
      user.tenantId,
      this.branch(user),
      dto,
      user.sub,
    );
  }

  @RequirePermissions('delivery.config.manage')
  @RequireIdempotency({
    scope: 'sinapse.quality.rule.update',
    receiptVersion: 1,
    execution: 'http',
  })
  @Put('delivery/sinapse/quality/rules/:id')
  updateRule(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateSinapseQualityRuleDto,
    @Headers('if-match') ifMatch?: string,
  ) {
    return this.qualityConfig.updateRule(
      user.tenantId,
      this.branch(user),
      id,
      parseConfigIfMatch(ifMatch),
      dto,
      user.sub,
    );
  }

  @RequirePermissions('delivery.view')
  @Get('delivery/sinapse/departures')
  departures(@CurrentUser() user: JwtPayload) {
    return this.arrival.departures(user.tenantId, this.branch(user));
  }

  @RequirePermissions('delivery.dispatch')
  @RequireIdempotency({
    scope: 'sinapse.arrival.decision-action',
    receiptVersion: 1,
    execution: 'http',
  })
  @Post('delivery/sinapse/decisions/:decisionId/action')
  action(
    @CurrentUser() user: JwtPayload,
    @Param('decisionId') decisionId: string,
    @Body() dto: SinapseDecisionActionDto,
  ) {
    return this.arrival.recordAction(
      user.tenantId,
      this.branch(user),
      decisionId,
      dto.action,
      dto.overrideReason,
      user.sub,
    );
  }

  @RequirePermissions('delivery.view')
  @Get('delivery/sinapse/outcomes/summary')
  outcomesSummary(
    @CurrentUser() user: JwtPayload,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.outcomes.summary(user.tenantId, this.branch(user), {
      from,
      to,
    });
  }

  @RequirePermissions('kitchen.queue.view')
  @Get('kitchen/departure-hints')
  departureHints(@CurrentUser() user: JwtPayload) {
    return this.arrival.departureHints(user.tenantId, this.branch(user));
  }

  private branch(user: JwtPayload): string {
    if (!user.branchId)
      throw new BadRequestException('Usuário sem filial ativa');
    return user.branchId;
  }
}
