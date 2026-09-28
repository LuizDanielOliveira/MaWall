import {
  Body,
  Controller,
  Headers,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import {
  ReleaseCapabilityGuard,
  RequireReleaseCapability,
} from '../config/release-capability.guard';
import { RequireIdempotency } from '../domain-events/require-idempotency.decorator';
import { SinapsePlanDispatchDto } from './delivery.dto';
import {
  SINAPSE_PLAN_DISPATCH_SCOPE,
  SinapsePlanDispatchService,
} from './sinapse-plan-dispatch.service';

/**
 * "DESPACHAR ESTA CORRIDA" — aplicar a sugestao da Sinapse (Entregas V3 8.7,
 * V3-AI07/AI08).
 *
 * MORA EM `DeliveryModule`, e nao ao lado das outras rotas da Sinapse
 * (`ArrivalController`, no `CoreAiModule`): quem despacha e o modulo de
 * entregas, e a aplicacao passa pelos nucleos dele (`assignWithin`,
 * `dispatchRunWithin`). Importar o `CoreAiModule` aqui fecharia um ciclo; o
 * que a aplicacao le da Sinapse e puro (`arrival-plan-application.ts`,
 * `arrival-mode.ts`).
 *
 * PERMISSOES (PD12): `delivery.assign` E `delivery.dispatch` — o gesto
 * atribui as paradas pendentes e despacha a corrida, e `PermissionGuard`
 * exige TODAS as chaves listadas. Sem uma delas, 403.
 *
 * IDEMPOTENCIA: comando de DOMINIO (`execution: 'domain'`). As pernas sao
 * medidas FORA da transacao; a transacao do kernel trava, confere, atribui,
 * despacha e grava o recibo; os avisos saem depois do commit. `Idempotency-Key`
 * obrigatorio (400 sem ele); a mesma chave devolve a mesma resposta e uma
 * corrida so.
 */
@RequireReleaseCapability('DELIVERY_ENABLED')
@UseGuards(JwtAuthGuard, PermissionGuard, ReleaseCapabilityGuard)
@Controller('delivery/sinapse')
export class SinapsePlanDispatchController {
  constructor(private readonly plans: SinapsePlanDispatchService) {}

  @RequirePermissions('delivery.assign', 'delivery.dispatch')
  @RequireIdempotency({
    scope: SINAPSE_PLAN_DISPATCH_SCOPE,
    execution: 'domain',
    receiptVersion: 1,
  })
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('decisions/:decisionId/dispatch')
  dispatch(
    @CurrentUser() user: JwtPayload,
    @Param('decisionId') decisionId: string,
    @Body() body: SinapsePlanDispatchDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.plans.dispatch(
      user,
      decisionId,
      {
        planId: body.planId,
        courierId: body.courierId,
        stopIds: body.stopIds,
        changeFundCents: body.changeFundCents ?? null,
      },
      key,
    );
  }
}
