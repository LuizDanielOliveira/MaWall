import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Prisma, SubscriptionStatus } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { StepUpGuard } from '../auth/guards/step-up.guard';
import { SuperAdminGuard } from '../auth/guards/super-admin.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { CommercialAdminService } from './commercial-admin.service';
import { EntitlementsService } from './entitlements.service';

@RequireTransactionalMutations('commercial-platform')
@UseGuards(JwtAuthGuard, SuperAdminGuard)
@Controller('platform/tenants/:tenantId/commercial')
export class CommercialPlatformController {
  constructor(
    private readonly entitlements: EntitlementsService,
    private readonly admin: CommercialAdminService,
  ) {}

  @Get('subscription')
  subscription(@Param('tenantId') tenantId: string) {
    return this.entitlements.subscriptionSummary(tenantId);
  }

  @Get('usage')
  usage(@Param('tenantId') tenantId: string) {
    return this.entitlements.usageSummary(tenantId);
  }

  @UseGuards(StepUpGuard)
  @Post('subscription')
  assignSubscription(
    @Param('tenantId') tenantId: string,
    @CurrentUser() user: JwtPayload,
    @Body()
    body: {
      planCode?: string;
      planVersion?: number;
      status?: 'TRIAL' | 'ACTIVE';
      startsAt?: string;
      currentPeriodStart?: string;
      currentPeriodEnd?: string;
      trialEndsAt?: string | null;
      idempotencyKey?: string;
    },
  ) {
    if (body.status !== 'TRIAL' && body.status !== 'ACTIVE') {
      throw new BadRequestException('Status inicial de assinatura invalido.');
    }
    if (
      body.planVersion !== undefined &&
      (!Number.isSafeInteger(body.planVersion) || body.planVersion <= 0)
    ) {
      throw new BadRequestException('Versao do plano invalida.');
    }
    return this.admin.assignSubscription({
      tenantId,
      actorId: user.sub,
      planCode: String(body.planCode ?? ''),
      planVersion: body.planVersion,
      status: body.status,
      startsAt: requiredDate(body.startsAt, 'startsAt'),
      currentPeriodStart: requiredDate(
        body.currentPeriodStart,
        'currentPeriodStart',
      ),
      currentPeriodEnd: requiredDate(body.currentPeriodEnd, 'currentPeriodEnd'),
      trialEndsAt: optionalDate(body.trialEndsAt, 'trialEndsAt'),
      idempotencyKey: String(body.idempotencyKey ?? ''),
    });
  }

  @UseGuards(StepUpGuard)
  @Patch('subscription')
  updateSubscription(
    @Param('tenantId') tenantId: string,
    @CurrentUser() user: JwtPayload,
    @Body()
    body: {
      status?: SubscriptionStatus;
      currentPeriodStart?: string;
      currentPeriodEnd?: string;
      graceEndsAt?: string | null;
      /**
       * A data prometida no aviso de D+25. O SERVICO e quem a exige para
       * `SUSPENSION_SCHEDULED` — a validacao desta rota so confere se o status
       * pertence ao enum, e por isso ela sozinha aceitaria o estado incompleto.
       */
      suspensionScheduledFor?: string | null;
    },
  ) {
    if (
      !body.status ||
      !Object.values(SubscriptionStatus).includes(body.status)
    ) {
      throw new BadRequestException('Status de assinatura invalido.');
    }
    return this.admin.updateSubscription({
      tenantId,
      actorId: user.sub,
      status: body.status,
      currentPeriodStart: body.currentPeriodStart
        ? requiredDate(body.currentPeriodStart, 'currentPeriodStart')
        : undefined,
      currentPeriodEnd: body.currentPeriodEnd
        ? requiredDate(body.currentPeriodEnd, 'currentPeriodEnd')
        : undefined,
      graceEndsAt: optionalDate(body.graceEndsAt, 'graceEndsAt'),
      suspensionScheduledFor: optionalDate(
        body.suspensionScheduledFor,
        'suspensionScheduledFor',
      ),
    });
  }

  /**
   * Reativacao: devolve acesso de verdade (status + periodo cobrindo agora),
   * sem tocar em nenhum dado da conta. Idempotente por construcao — com o
   * portao ja aberto ela nao escreve nada e responde `reactivated: false`.
   *
   * Existe separada do PATCH de status porque mudar status NAO reabre o
   * portao: era o defeito que fazia o painel dizer "Ativo" com o cliente
   * ainda trancado.
   */
  @UseGuards(StepUpGuard)
  @Post('subscription/reactivate')
  reactivateSubscription(
    @Param('tenantId') tenantId: string,
    @CurrentUser() user: JwtPayload,
    @Body()
    body: {
      currentPeriodEnd?: string | null;
      reason?: string;
    },
  ) {
    return this.admin.reactivateSubscription({
      tenantId,
      actorId: user.sub,
      currentPeriodEnd: optionalDate(
        body?.currentPeriodEnd,
        'currentPeriodEnd',
      ),
      reason: body?.reason,
    });
  }

  @UseGuards(StepUpGuard)
  @Post('overrides')
  grantOverride(
    @Param('tenantId') tenantId: string,
    @CurrentUser() user: JwtPayload,
    @Body()
    body: {
      operationKey?: string;
      capability?: string;
      enabled?: boolean | null;
      limit?: number | null;
      config?: unknown;
      reason?: string;
      expiresAt?: string | null;
    },
  ) {
    return this.admin.grantOverride({
      tenantId,
      actorId: user.sub,
      operationKey: String(body.operationKey ?? ''),
      capability: String(body.capability ?? ''),
      enabled: body.enabled,
      limit: body.limit,
      config: toJson(body.config),
      reason: String(body.reason ?? ''),
      expiresAt: optionalDate(body.expiresAt, 'expiresAt'),
    });
  }

  @UseGuards(StepUpGuard)
  @Post('overrides/:overrideId/revoke')
  revokeOverride(
    @Param('tenantId') tenantId: string,
    @Param('overrideId') overrideId: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.admin.revokeOverride({
      tenantId,
      actorId: user.sub,
      overrideId,
    });
  }
}

@UseGuards(JwtAuthGuard, SuperAdminGuard)
@Controller('platform/commercial')
export class CommercialPlansPlatformController {
  constructor(private readonly admin: CommercialAdminService) {}

  @Get('plans')
  plans() {
    return this.admin.listPlans();
  }
}

function requiredDate(value: unknown, field: string) {
  if (typeof value !== 'string' || !value) {
    throw new BadRequestException(`${field} e obrigatorio.`);
  }
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw new BadRequestException(`${field} e invalido.`);
  }
  return date;
}

function optionalDate(value: unknown, field: string): Date | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  return requiredDate(value, field);
}

function toJson(value: unknown): Prisma.InputJsonValue | undefined {
  return value === undefined
    ? undefined
    : (JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue);
}
