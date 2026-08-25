import {
  BadRequestException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Optional,
} from '@nestjs/common';
import { Prisma, SubscriptionStatus } from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import {
  BILLING_CLOCK,
  SystemBillingClock,
  type BillingClock,
} from './billing-clock';
import {
  assertCommercialReplay,
  commercialOperationFingerprint,
} from './commercial-idempotency';
import {
  assertSubscriptionTransition,
  LIVE_SUBSCRIPTION_STATUSES,
} from './commercial.types';
import {
  DEFAULT_REACTIVATION_DAYS,
  reactivationPeriodEnd,
  subscriptionAccess,
} from './subscription-access';

/*
 * "CORRENTE" = tudo que nao e CANCELLED, e a lista mora num lugar so.
 *
 * Era uma copia local dos mesmos quatro valores, e ao acrescentar os degraus da
 * regua de 25/08/2026 ela viraria tres defeitos silenciosos de uma vez: uma
 * conta em LIMITED nao seria encontrada pelo PATCH ("Assinatura atual nao
 * encontrada"), a reativacao criaria uma linha NOVA em vez de reativar a
 * existente, e atribuir plano deixaria a anterior viva — duas assinaturas
 * correntes no mesmo tenant.
 */
const CURRENT_STATUSES = LIVE_SUBSCRIPTION_STATUSES;

/** Status que CONCEDEM acesso e por isso exigem periodo vigente. */
const ACCESS_GRANTING_STATUSES = [
  SubscriptionStatus.TRIAL,
  SubscriptionStatus.ACTIVE,
] as const;

@Injectable()
export class CommercialAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    @Optional()
    @Inject(BILLING_CLOCK)
    private readonly clock: BillingClock = new SystemBillingClock(),
  ) {}

  listPlans() {
    return this.prisma.plan.findMany({
      orderBy: { code: 'asc' },
      include: {
        versions: {
          orderBy: { version: 'desc' },
          include: { entitlements: { orderBy: { capability: 'asc' } } },
        },
      },
    });
  }

  async assignSubscription(input: {
    tenantId: string;
    actorId: string;
    planCode: string;
    planVersion?: number;
    status: 'TRIAL' | 'ACTIVE';
    startsAt: Date;
    currentPeriodStart: Date;
    currentPeriodEnd: Date;
    trialEndsAt?: Date | null;
    idempotencyKey: string;
  }) {
    validateOperationKey(input.idempotencyKey);
    validatePeriod(input.currentPeriodStart, input.currentPeriodEnd);
    // Atribuir plano com periodo INTEIRO no passado fabrica em um clique a
    // conta morta que a reativacao existe para consertar: a linha nasce
    // "ACTIVE", o painel escreve sucesso e findEffectiveSubscription devolve
    // null. Tapar so a saida (updateSubscription) deixaria a entrada aberta.
    const now = this.clock.now();
    if (input.currentPeriodEnd <= now) {
      throw new BadRequestException(
        'Periodo contratado ja vencido: informe currentPeriodEnd no futuro.',
      );
    }
    if (
      input.status === SubscriptionStatus.TRIAL &&
      input.trialEndsAt &&
      input.trialEndsAt <= now
    ) {
      throw new BadRequestException(
        'Trial ja vencido: informe trialEndsAt no futuro.',
      );
    }
    if (
      !Number.isFinite(input.startsAt.getTime()) ||
      input.startsAt > input.currentPeriodStart
    ) {
      throw new BadRequestException(
        'O inicio da assinatura deve anteceder ou coincidir com o periodo atual.',
      );
    }
    if (
      input.status === SubscriptionStatus.ACTIVE &&
      input.trialEndsAt !== undefined &&
      input.trialEndsAt !== null
    ) {
      throw new BadRequestException(
        'Assinatura ativa nao deve carregar uma data de trial.',
      );
    }
    if (
      input.status === SubscriptionStatus.TRIAL &&
      (!input.trialEndsAt ||
        input.trialEndsAt <= input.startsAt ||
        input.trialEndsAt > input.currentPeriodEnd)
    ) {
      throw new BadRequestException(
        'Trial precisa terminar depois do inicio e dentro do periodo contratado.',
      );
    }
    const provider = `platform:${input.tenantId}`;
    const fingerprint = commercialOperationFingerprint({
      tenantId: input.tenantId,
      planCode: input.planCode,
      planVersion: input.planVersion,
      status: input.status,
      startsAt: input.startsAt,
      currentPeriodStart: input.currentPeriodStart,
      currentPeriodEnd: input.currentPeriodEnd,
      trialEndsAt: input.trialEndsAt ?? null,
    });
    return this.prisma.$transaction(async (tx) => {
      await lockCommercialTenant(tx, input.tenantId);
      const replay = await tx.tenantSubscription.findUnique({
        where: {
          externalProvider_externalReference: {
            externalProvider: provider,
            externalReference: input.idempotencyKey,
          },
        },
        include: {
          planVersion: { include: { plan: true, entitlements: true } },
        },
      });
      if (replay) {
        assertCommercialReplay(replay.operationFingerprint, fingerprint);
        return replay;
      }

      const planVersion = await tx.planVersion.findFirst({
        where: {
          plan: { code: input.planCode, isActive: true },
          ...(input.planVersion !== undefined
            ? { version: input.planVersion }
            : {}),
          effectiveAt: { lte: new Date() },
          OR: [{ retiredAt: null }, { retiredAt: { gt: new Date() } }],
        },
        orderBy: { version: 'desc' },
        include: { plan: true },
      });
      if (!planVersion)
        throw new BadRequestException('Plano/versao indisponivel.');

      const previous = await tx.tenantSubscription.findFirst({
        where: {
          tenantId: input.tenantId,
          status: { in: [...CURRENT_STATUSES] },
        },
        orderBy: { createdAt: 'desc' },
      });
      if (previous) {
        await tx.tenantSubscription.update({
          where: { id: previous.id },
          data: {
            status: SubscriptionStatus.CANCELLED,
            cancelledAt: new Date(),
          },
        });
      }

      const subscription = await tx.tenantSubscription.create({
        data: {
          tenantId: input.tenantId,
          planVersionId: planVersion.id,
          status: input.status,
          startsAt: input.startsAt,
          trialEndsAt: input.trialEndsAt,
          currentPeriodStart: input.currentPeriodStart,
          currentPeriodEnd: input.currentPeriodEnd,
          externalProvider: provider,
          externalReference: input.idempotencyKey,
          operationFingerprint: fingerprint,
          createdBy: input.actorId,
        },
        include: {
          planVersion: { include: { plan: true, entitlements: true } },
        },
      });
      await this.audit.createWithin(tx, {
        tenantId: input.tenantId,
        userId: input.actorId,
        action: 'commercial.subscription.assigned',
        entity: 'TenantSubscription',
        entityId: subscription.id,
        before: auditJson(previous),
        after: auditJson({
          planCode: planVersion.plan.code,
          planVersion: planVersion.version,
          status: subscription.status,
          periodStart: subscription.currentPeriodStart,
          periodEnd: subscription.currentPeriodEnd,
        }),
        metadata: { idempotencyKey: input.idempotencyKey },
      });
      return subscription;
    });
  }

  async updateSubscription(input: {
    tenantId: string;
    actorId: string;
    status: SubscriptionStatus;
    currentPeriodStart?: Date;
    currentPeriodEnd?: Date;
    graceEndsAt?: Date | null;
    /** A data prometida no aviso de D+25. Obrigatoria em SUSPENSION_SCHEDULED. */
    suspensionScheduledFor?: Date | null;
  }) {
    return this.prisma.$transaction(async (tx) => {
      await lockCommercialTenant(tx, input.tenantId);
      const current = await tx.tenantSubscription.findFirst({
        where: {
          tenantId: input.tenantId,
          status: { in: [...CURRENT_STATUSES] },
        },
        orderBy: { createdAt: 'desc' },
      });
      if (!current)
        throw new BadRequestException('Assinatura atual nao encontrada.');
      const periodStart =
        input.currentPeriodStart ?? current.currentPeriodStart;
      const periodEnd = input.currentPeriodEnd ?? current.currentPeriodEnd;
      validatePeriod(periodStart, periodEnd);
      assertSubscriptionTransition(current.status, input.status);
      // INVARIANTE DE REATIVACAO (do servidor, nao do formulario): status que
      // concede acesso exige periodo cobrindo AGORA. Sem isto, marcar ACTIVE
      // numa assinatura com currentPeriodEnd no passado grava "Ativo",
      // escreve auditoria de sucesso, fecha o editor na cara do super-admin
      // — e o cliente continua trancado, porque findEffectiveSubscription
      // segue devolvendo null. Recusar e a unica resposta honesta; derivar um
      // periodo aqui inventaria um ciclo de faturamento que ninguem escolheu.
      const now = this.clock.now();
      if (
        (ACCESS_GRANTING_STATUSES as readonly SubscriptionStatus[]).includes(
          input.status,
        ) &&
        periodEnd <= now
      ) {
        throw new BadRequestException(
          'Reativar exige um periodo vigente: informe currentPeriodEnd no ' +
            'futuro ou use a reativacao (POST commercial/subscription/reactivate).',
        );
      }
      if (
        input.status === SubscriptionStatus.TRIAL &&
        (!current.trialEndsAt || current.trialEndsAt <= now)
      ) {
        throw new BadRequestException(
          'Trial ja vencido: reative ou atribua um plano em vez de remarcar TRIAL.',
        );
      }
      const graceEndsAt =
        input.graceEndsAt === undefined
          ? current.graceEndsAt
          : input.graceEndsAt;
      if (graceEndsAt && !Number.isFinite(graceEndsAt.getTime())) {
        throw new BadRequestException('Fim do periodo de carencia invalido.');
      }
      if (input.status === SubscriptionStatus.PAST_DUE && !graceEndsAt) {
        throw new BadRequestException(
          'Assinatura inadimplente exige fim do periodo de carencia.',
        );
      }
      /*
       * ESTADO QUE PROMETE DATA TEM DE TER DATA — o mesmo padrao que a linha
       * acima aplica a `PAST_DUE`, e que o CHECK do banco agora impoe.
       *
       * A politica de 25/08/2026 diz "D+25: aviso formal com data e hora da
       * suspensao". Gravar `SUSPENSION_SCHEDULED` sem
       * `suspensionScheduledFor` produziria um aviso que promete
       * previsibilidade e entrega "quando o job resolver rodar" — que e pior do
       * que nao avisar. Sem esta guarda, o `PATCH` do super-admin aceitaria o
       * estado incompleto, porque a validacao da rota so confere se o valor
       * pertence ao enum.
       */
      const suspensionScheduledFor =
        input.suspensionScheduledFor === undefined
          ? current.suspensionScheduledFor
          : input.suspensionScheduledFor;
      if (
        suspensionScheduledFor &&
        !Number.isFinite(suspensionScheduledFor.getTime())
      ) {
        throw new BadRequestException('Data da suspensao agendada invalida.');
      }
      if (
        input.status === SubscriptionStatus.SUSPENSION_SCHEDULED &&
        !suspensionScheduledFor
      ) {
        throw new BadRequestException(
          'Suspensao agendada exige a data e hora prometida ao cliente.',
        );
      }
      const clearsDunning =
        input.status === SubscriptionStatus.ACTIVE ||
        input.status === SubscriptionStatus.CANCELLED;
      const updated = await tx.tenantSubscription.update({
        where: { id: current.id },
        data: {
          status: input.status,
          currentPeriodStart: periodStart,
          currentPeriodEnd: periodEnd,
          graceEndsAt:
            input.status === SubscriptionStatus.ACTIVE ? null : graceEndsAt,
          trialEndsAt:
            input.status === SubscriptionStatus.TRIAL
              ? current.trialEndsAt
              : null,
          cancelledAt:
            input.status === SubscriptionStatus.CANCELLED ? new Date() : null,
          // A data so sobrevive no estado que a promete. Sair de
          // SUSPENSION_SCHEDULED — por pagamento ou por acordo — apaga a
          // promessa junto: uma data de suspensao pendurada numa conta ACTIVE
          // reapareceria no proximo relatorio como um corte marcado que
          // ninguem marcou.
          suspensionScheduledFor:
            input.status === SubscriptionStatus.SUSPENSION_SCHEDULED
              ? suspensionScheduledFor
              : null,
          // Reativacao/cancelamento manual zera o DEGRAU de dunning da
          // assinatura (dunningAttempts) e desagenda a recobranca
          // (nextChargeAt). Atencao ao efeito: com dunningAttempts=0 uma
          // fatura OPEN do lifecycle volta a ser elegivel para cobranca no
          // proximo tick — e o comportamento desejado (a divida existe), e e
          // seguro porque a idempotencyKey deriva do contador POR FATURA
          // (BillingInvoice.chargeAttempts), que nunca reseta: a tentativa
          // chega FRESCA ao provider em vez de replayar recusa queimada
          // (achado BILL-SAAS-001). Quem quiser reativar SEM recobrar deve
          // quitar/anular a fatura aberta, nao contar com este reset.
          ...(clearsDunning ? { dunningAttempts: 0, nextChargeAt: null } : {}),
        },
      });
      await this.audit.createWithin(tx, {
        tenantId: input.tenantId,
        userId: input.actorId,
        action: 'commercial.subscription.updated',
        entity: 'TenantSubscription',
        entityId: updated.id,
        before: auditJson(current),
        after: auditJson(updated),
      });
      return updated;
    });
  }

  /**
   * REATIVACAO — devolve acesso de verdade, na hora.
   *
   * Regra de produto do dono: suspensao e expiracao sao um PORTAO que fecha e
   * reabre, nunca uma exclusao. Pagar (ou reativar pelo painel) tem de devolver
   * acesso imediatamente, e nenhum dado da conta pode ser tocado no caminho.
   *
   * O que esta operacao garante, tudo dentro da mesma transacao com lock por
   * tenant:
   *
   * 1. ACESSO DE VERDADE. Status que concede acesso E periodo cobrindo agora.
   *    Marcar "ACTIVE" sem mexer no periodo vencido — o que a UI fazia — grava
   *    um rotulo verde sobre um portao fechado. Aqui a pos-condicao e checada
   *    contra a MESMA regra que decide capability: se o acesso nao voltou, a
   *    transacao aborta em vez de reportar sucesso.
   * 2. NUNCA ENCURTA. O fim de periodo resultante e o MAIOR entre o que a
   *    assinatura ja tinha e a janela concedida agora.
   * 3. IDEMPOTENTE SEM CHAVE. Quando o portao ja esta aberto a operacao NAO
   *    escreve nada e devolve `reactivated: false`. Dois cliques (ou dois
   *    operadores) nao empilham 30 + 30 dias.
   * 4. CANCELADA E TERMINAL, MAS NAO E BECO. CANCELLED nao aceita transicao
   *    (commercial.types), entao a reativacao cria uma assinatura NOVA na
   *    mesma versao de plano e PRESERVA a cancelada como historico — a conta
   *    e os dados do cliente nunca sao tocados.
   *
   * A carencia (graceEndsAt) so e zerada DEPOIS de garantido o periodo futuro:
   * como era ela que sustentava o acesso em PAST_DUE, limpar antes seria a
   * propria transacao de "reativar" removendo o acesso.
   */
  async reactivateSubscription(input: {
    tenantId: string;
    actorId: string;
    /** Opcional: ate quando conceder. Ausente = janela padrao a partir de agora. */
    currentPeriodEnd?: Date | null;
    reason?: string;
  }) {
    const reason = (input.reason ?? '').trim();
    if (reason.length > 500) {
      throw new BadRequestException('Motivo da reativacao invalido.');
    }
    const requestedPeriodEnd = input.currentPeriodEnd ?? null;
    if (requestedPeriodEnd && !Number.isFinite(requestedPeriodEnd.getTime())) {
      throw new BadRequestException('Fim de periodo da reativacao invalido.');
    }

    return this.prisma.$transaction(async (tx) => {
      await lockCommercialTenant(tx, input.tenantId);
      const now = this.clock.now();
      if (requestedPeriodEnd && requestedPeriodEnd <= now) {
        throw new BadRequestException(
          'Reativar exige um periodo vigente: currentPeriodEnd precisa ser futuro.',
        );
      }
      const current = await tx.tenantSubscription.findFirst({
        where: {
          tenantId: input.tenantId,
          status: { in: [...CURRENT_STATUSES] },
        },
        orderBy: { createdAt: 'desc' },
      });

      if (current) {
        const before = subscriptionAccess(current, now);
        if (before.effective) {
          // Portao ja aberto: nada a consertar. Nao escrever aqui e o que
          // torna a operacao idempotente sem chave de idempotencia.
          return {
            subscription: current,
            reactivated: false,
            created: false,
            access: before,
          };
        }
        assertSubscriptionTransition(current.status, SubscriptionStatus.ACTIVE);
        const periodEnd = reactivationPeriodEnd({
          now,
          currentPeriodEnd: current.currentPeriodEnd,
          requestedPeriodEnd,
        });
        // Janela so alarga: um inicio no futuro tornaria a assinatura
        // inefetiva mesmo com fim de periodo correto.
        const periodStart =
          current.currentPeriodStart <= now ? current.currentPeriodStart : now;
        const startsAt = current.startsAt <= now ? current.startsAt : now;
        const updated = await tx.tenantSubscription.update({
          where: { tenantId_id: { tenantId: input.tenantId, id: current.id } },
          data: {
            status: SubscriptionStatus.ACTIVE,
            startsAt,
            currentPeriodStart: periodStart,
            currentPeriodEnd: periodEnd,
            // Trial vencido vira assinatura ativa: a conta do cliente e a
            // mesma, com os mesmos dados. Nada e recriado.
            trialEndsAt: null,
            graceEndsAt: null,
            cancelledAt: null,
            // Sem isto o lifecycle cancelaria de novo no fim do ciclo e a
            // reativacao teria prazo de validade silencioso.
            cancelAtPeriodEnd: false,
            // Mesmo efeito (e mesma seguranca) documentados em
            // updateSubscription: a chave de cobranca deriva do contador POR
            // FATURA, entao a proxima tentativa chega fresca ao provider.
            dunningAttempts: 0,
            nextChargeAt: null,
          },
        });
        const access = assertAccessRestored(updated, now);
        await this.audit.createWithin(tx, {
          tenantId: input.tenantId,
          userId: input.actorId,
          action: 'commercial.subscription.reactivated',
          entity: 'TenantSubscription',
          entityId: updated.id,
          before: auditJson(current),
          after: auditJson(updated),
          metadata: {
            blockedBy: before.blockedBy,
            previousState: before.state,
            derivedPeriod: requestedPeriodEnd === null,
            windowDays: DEFAULT_REACTIVATION_DAYS,
            ...(reason ? { reason } : {}),
          },
        });
        return {
          subscription: updated,
          reactivated: true,
          created: false,
          access,
        };
      }

      // Sem assinatura corrente: a ultima e CANCELADA (terminal) ou a conta
      // nunca teve plano. Nos dois casos nada e apagado; a diferenca e se ha
      // versao de plano para reabrir sem escolha nova do operador.
      const cancelled = await tx.tenantSubscription.findFirst({
        where: {
          tenantId: input.tenantId,
          status: SubscriptionStatus.CANCELLED,
        },
        orderBy: [{ cancelledAt: 'desc' }, { createdAt: 'desc' }],
      });
      if (!cancelled) {
        throw new BadRequestException(
          'Conta sem assinatura para reativar: atribua um plano.',
        );
      }
      const periodEnd = reactivationPeriodEnd({
        now,
        currentPeriodEnd: cancelled.currentPeriodEnd,
        requestedPeriodEnd,
      });
      const created = await tx.tenantSubscription.create({
        data: {
          tenantId: input.tenantId,
          planVersionId: cancelled.planVersionId,
          status: SubscriptionStatus.ACTIVE,
          startsAt: now,
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
          createdBy: input.actorId,
        },
      });
      const access = assertAccessRestored(created, now);
      await this.audit.createWithin(tx, {
        tenantId: input.tenantId,
        userId: input.actorId,
        action: 'commercial.subscription.reactivated',
        entity: 'TenantSubscription',
        entityId: created.id,
        before: auditJson(cancelled),
        after: auditJson(created),
        metadata: {
          previousSubscriptionId: cancelled.id,
          previousState: 'CANCELLED',
          derivedPeriod: requestedPeriodEnd === null,
          windowDays: DEFAULT_REACTIVATION_DAYS,
          ...(reason ? { reason } : {}),
        },
      });
      return {
        subscription: created,
        reactivated: true,
        created: true,
        access,
      };
    });
  }

  async grantOverride(input: {
    tenantId: string;
    actorId: string;
    operationKey: string;
    capability: string;
    enabled?: boolean | null;
    limit?: number | null;
    config?: Prisma.InputJsonValue;
    reason: string;
    expiresAt?: Date | null;
  }) {
    validateOperationKey(input.operationKey);
    const capability = input.capability.trim();
    const reason = input.reason.trim();
    if (!/^[a-z][a-z0-9_.-]{2,120}$/.test(capability)) {
      throw new BadRequestException('Capability invalida.');
    }
    if (reason.length < 3 || reason.length > 500) {
      throw new BadRequestException('Motivo do override invalido.');
    }
    if (
      input.enabled === undefined &&
      input.limit === undefined &&
      input.config === undefined
    ) {
      throw new BadRequestException('Override sem alteracao efetiva.');
    }
    if (
      input.enabled !== undefined &&
      input.enabled !== null &&
      typeof input.enabled !== 'boolean'
    ) {
      throw new BadRequestException('Flag enabled do override invalida.');
    }
    if (
      input.limit !== undefined &&
      input.limit !== null &&
      (!Number.isSafeInteger(input.limit) || input.limit < 0)
    ) {
      throw new BadRequestException('Limite do override invalido.');
    }
    if (input.expiresAt && input.expiresAt <= new Date()) {
      throw new BadRequestException('Override precisa expirar no futuro.');
    }
    const fingerprint = commercialOperationFingerprint({
      tenantId: input.tenantId,
      capability,
      enabled: input.enabled,
      limit: input.limit,
      config: input.config,
      reason,
      expiresAt: input.expiresAt ?? null,
    });

    return this.prisma.$transaction(async (tx) => {
      await lockCommercialTenant(tx, input.tenantId);
      const replay = await tx.subscriptionOverride.findUnique({
        where: {
          tenantId_operationKey: {
            tenantId: input.tenantId,
            operationKey: input.operationKey,
          },
        },
      });
      if (replay) {
        assertCommercialReplay(replay.operationFingerprint, fingerprint);
        return replay;
      }
      const override = await tx.subscriptionOverride.create({
        data: {
          tenantId: input.tenantId,
          capability,
          enabled: input.enabled,
          limit: input.limit,
          config: input.config,
          reason,
          actorId: input.actorId,
          operationKey: input.operationKey,
          operationFingerprint: fingerprint,
          expiresAt: input.expiresAt,
        },
      });
      await this.audit.createWithin(tx, {
        tenantId: input.tenantId,
        userId: input.actorId,
        action: 'commercial.override.granted',
        entity: 'SubscriptionOverride',
        entityId: override.id,
        after: auditJson(override),
        metadata: { operationKey: input.operationKey },
      });
      return override;
    });
  }

  async revokeOverride(input: {
    tenantId: string;
    actorId: string;
    overrideId: string;
  }) {
    return this.prisma.$transaction(async (tx) => {
      await lockCommercialTenant(tx, input.tenantId);
      const current = await tx.subscriptionOverride.findFirst({
        where: { id: input.overrideId, tenantId: input.tenantId },
      });
      if (!current) throw new BadRequestException('Override nao encontrado.');
      if (current.revokedAt) return current;
      const revoked = await tx.subscriptionOverride.update({
        where: { id: current.id },
        data: { revokedAt: new Date(), revokedBy: input.actorId },
      });
      await this.audit.createWithin(tx, {
        tenantId: input.tenantId,
        userId: input.actorId,
        action: 'commercial.override.revoked',
        entity: 'SubscriptionOverride',
        entityId: revoked.id,
        before: auditJson(current),
        after: auditJson(revoked),
      });
      return revoked;
    });
  }
}

/**
 * Lock consultivo por tenant, compartilhado entre as operacoes manuais do
 * super-admin e o SubscriptionLifecycleService: transicao automatica e
 * transicao manual sobre o mesmo tenant nunca correm em paralelo.
 */
export async function lockCommercialTenant(
  tx: Prisma.TransactionClient,
  tenantId: string,
) {
  await tx.$queryRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`commercial:${tenantId}`}, 0)) IS NULL AS "locked"`,
  );
}

/**
 * Pos-condicao da reativacao, medida com a MESMA regra que decide capability.
 *
 * E o que separa "reativado" de "rotulo verde": a operacao so pode dizer que
 * devolveu acesso se a linha gravada realmente concede acesso agora. Falhar
 * aqui aborta a transacao — nada e escrito, nada e auditado como sucesso.
 */
function assertAccessRestored(
  subscription: Parameters<typeof subscriptionAccess>[0],
  now: Date,
) {
  const access = subscriptionAccess(subscription, now);
  if (!access.effective) {
    throw new InternalServerErrorException(
      `Reativacao nao devolveu acesso (${access.state}/${access.blockedBy ?? 'desconhecido'}).`,
    );
  }
  return access;
}

function validatePeriod(start: Date, end: Date) {
  if (
    !Number.isFinite(start.getTime()) ||
    !Number.isFinite(end.getTime()) ||
    end <= start
  ) {
    throw new BadRequestException('Periodo de assinatura invalido.');
  }
}

function validateOperationKey(value: string) {
  if (!/^[A-Za-z0-9._:-]{8,120}$/.test(value)) {
    throw new BadRequestException('Chave idempotente invalida.');
  }
}

function auditJson(value: unknown): Prisma.InputJsonValue | undefined {
  return value === null || value === undefined
    ? undefined
    : (JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue);
}
