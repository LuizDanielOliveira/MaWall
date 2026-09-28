import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Put,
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
import { ArrivalService } from './arrival.service';
import { SinapseDecisionActionDto } from './arrival.dto';
import {
  ArrivalConfigService,
  UpdateSinapseArrivalConfigDto,
  parseConfigIfMatch,
} from './arrival-config';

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
 */
@RequireReleaseCapability('DELIVERY_ENABLED')
@UseGuards(JwtAuthGuard, PermissionGuard, ReleaseCapabilityGuard)
@Controller()
export class ArrivalController {
  constructor(
    private readonly arrival: ArrivalService,
    private readonly arrivalConfig: ArrivalConfigService,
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
