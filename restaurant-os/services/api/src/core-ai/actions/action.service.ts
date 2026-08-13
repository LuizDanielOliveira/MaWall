import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { JwtPayload } from '../../auth/auth.types';
import type { BackgroundJobLeaseExecutionContext } from '../../background-jobs/background-job-lease.service';
import { UsageReservationsService } from '../../commercial/usage-reservations.service';
import { PrismaService } from '../../database/prisma.service';
import { AuditLogService } from '../../audit/audit.service';
import { UsersService } from '../../users/users.service';
import { TablesService } from '../../tables/tables.service';
import { BillsService } from '../../bills/bills.service';
import { KitchenService } from '../../kitchen/kitchen.service';
import { ProductsService } from '../../products/products.service';
import { ProcurementService } from '../../inventory/procurement.service';
import { MenuIntelService } from '../menu/menu-intel.service';
import { DemandService } from '../stock/demand.service';
import { InterventionExposureService } from '../exposure/intervention-exposure.service';
import {
  DomainEventsService,
  NOOP_DOMAIN_EVENTS,
} from '../../domain-events/domain-events.service';
import {
  opaqueOperationalRef,
  safeErrorDescriptor,
} from '../../observability/safe-log';
import type { Evidence, Statement } from '../guard/truth-guard';

/**
 * Ações com um clique (Fase 8-C): a recomendação vira um AiRecommendation
 * executável — modelo que já existia no schema (actionKey/actionData/status/
 * appliedBy/expiresAt) e estava sem uso.
 *
 * Segurança inegociável:
 * - Catálogo FECHADO: o texto é do Claude, a ação é deste mapeamento
 *   determinístico. O modelo nunca inventa uma ação.
 * - Permissão do USUÁRIO no clique (JWT não carrega permissões — resolvemos
 *   via UsersService, igual ao PermissionGuard).
 * - Estado revalidado no apply pelo SERVIÇO REAL (BillsService/TablesService
 *   mantêm suas próprias regras/eventos).
 * - Transição PENDING→APPLIED atômica (claim) contra duplo clique.
 * - Tudo auditado (AuditLog) e vira veredito de aprendizado (AiFeedback).
 * - Ações financeiras (registrar pagamento, fechar caixa) ficam FORA do v1.
 */

export type ActionKey =
  | 'table.request_bill'
  | 'table.mark_clean'
  | 'kitchen.prioritize_ticket'
  | 'menu.pause_item'
  | 'inventory.create_purchase_draft';

export type AutomatedExecutionGuard = (
  tx: Prisma.TransactionClient,
) => Promise<void>;

export interface ActionRecoveryResult {
  recoveredExecutions: number;
  failed: number;
}

export class ActionRecoveryError extends Error {
  constructor(readonly result: ActionRecoveryResult) {
    super('AI action recovery cycle failed');
    this.name = 'ActionRecoveryError';
  }
}

export interface ActionCatalogEntry {
  label: string;
  /** Permissão exigida do usuário que clica (mesma dos endpoints reais). */
  permission: string;
}

export const ACTION_CATALOG: Record<ActionKey, ActionCatalogEntry> = {
  'table.request_bill': {
    label: 'Fechar conta',
    permission: 'bill.request_payment',
  },
  'table.mark_clean': {
    label: 'Marcar limpa',
    permission: 'table.manage',
  },
  'kitchen.prioritize_ticket': {
    label: 'Priorizar preparo',
    permission: 'kitchen.item.start',
  },
  'menu.pause_item': {
    label: 'Pausar item do cardápio',
    permission: 'product.manage',
  },
  'inventory.create_purchase_draft': {
    label: 'Criar rascunho de compra',
    permission: 'inventory.manage',
  },
};

/** Mapeamento determinístico: tipo da evidência → ação do catálogo. */
export function actionKeyForKind(kind: string | undefined): ActionKey | null {
  if (kind === 'table_payment') return 'table.request_bill';
  if (kind === 'table_dirty') return 'table.mark_clean';
  if (kind === 'deadline_breach') return 'kitchen.prioritize_ticket';
  if (kind === 'menu') return 'menu.pause_item';
  if (kind === 'stock') return 'inventory.create_purchase_draft';
  return null;
}

/** Prefixo de ref exigido para cada ação — o alvo vem da própria evidência. */
export const ACTION_REF_PREFIX: Record<ActionKey, string> = {
  'table.request_bill': 'table:',
  'table.mark_clean': 'table:',
  'kitchen.prioritize_ticket': 'deadline:',
  'menu.pause_item': 'menu:',
  'inventory.create_purchase_draft': 'stock:',
};

export const RECOMMENDATION_TTL_MIN = 15;

/** Ator gravado quando a IA aplica sozinha (Degrau 2). */
export const AUTOPILOT_ACTOR = 'ai-autopilot';

/** Ator-sistema para o executor autônomo (satisfaz o que os serviços usam). */
function systemUser(tenantId: string, branchId: string): JwtPayload {
  return {
    sub: AUTOPILOT_ACTOR,
    tenantId,
    branchId,
    email: 'autopilot@system',
    authVersion: 1,
  };
}

type TableBaseActionData = {
  tableId: string;
  ref: string;
  decisionId: string;
};

type MarkCleanActionData = TableBaseActionData & {
  actionKey: 'table.mark_clean';
  expectedTableStatus: 'DIRTY';
  expectedTableUpdatedAt: string;
};

type RequestBillActionData = TableBaseActionData & {
  actionKey: 'table.request_bill';
  tableSessionId: string;
  billId: string;
  expectedBillStatus: 'OPEN';
  expectedBillUpdatedAt: string;
};

type PrioritizeTicketActionData = {
  actionKey: 'kitchen.prioritize_ticket';
  ref: string; // deadline:<operationalDeadlineId>
  decisionId: string;
  deadlineId: string;
  ticketId: string;
  ticketScope: 'kitchen' | 'bar';
  expectedTicketStatus: 'OPEN' | 'IN_PREPARATION';
  expectedTicketUpdatedAt: string;
};

type PauseMenuItemActionData = {
  actionKey: 'menu.pause_item';
  ref: string; // menu:<productId>
  decisionId: string;
  productId: string;
  expectedAvailable: true;
  expectedProductUpdatedAt: string;
};

type PurchaseDraftActionData = {
  actionKey: 'inventory.create_purchase_draft';
  ref: string; // stock:<ingredientId>
  decisionId: string;
  ingredientId: string;
  quantity: number;
  unitCostCents: number;
};

type ActionData =
  | MarkCleanActionData
  | RequestBillActionData
  | PrioritizeTicketActionData
  | PauseMenuItemActionData
  | PurchaseDraftActionData;

export const AI_ACTION_POLICY_VERSION = '2026-07-13.v2';
export const AI_ACTION_STALE_MS = 60_000;
export const AI_ACTION_LEASE_MS = 60_000;
const AI_ACTION_RETRY_DELAY_MS = 5_000;
const AI_ACTION_MAX_ATTEMPTS = 3;
const AI_ACTION_ERROR_MAX_LENGTH = 500;
export const AI_RECOMMENDATIONS_METRIC = 'ai.recommendations.monthly';
export const AI_EXECUTIONS_METRIC = 'ai.executions.monthly';
const AI_USAGE_RESERVATION_TTL_MS = 15 * 60_000;

type ExecutionContext = {
  id: string;
  recommendationId: string;
  tenantId: string;
  branchId: string;
  actorId: string | null;
  automated: boolean;
  status: string;
  leaseToken: string | null;
  effectCommittedAt: Date | null;
};

@Injectable()
export class ActionService {
  private readonly logger = new Logger(ActionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly users: UsersService,
    private readonly tables: TablesService,
    private readonly bills: BillsService,
    private readonly usage: UsageReservationsService,
    private readonly kitchen: KitchenService,
    private readonly products: ProductsService,
    private readonly procurement: ProcurementService,
    private readonly menuIntel: MenuIntelService,
    private readonly demand: DemandService,
    private readonly domainEvents: DomainEventsService = NOOP_DOMAIN_EVENTS,
    @Optional()
    private readonly exposure?: InterventionExposureService,
  ) {}

  /**
   * Materializa recomendações executáveis a partir da EVIDÊNCIA do briefing
   * (estado real do salão) — não do texto do modelo: se a mesa está suja/com
   * conta parada, a ação existe mesmo que o Claude tenha priorizado outra
   * frase. A afirmação que cita a ref (quando houver) vira a descrição.
   * Dedupe: uma PENDING viva por (actionKey, tableId). Nunca derruba o briefing.
   */
  async materializeFromBriefing(
    tenantId: string,
    branchId: string,
    decisionId: string,
    statements: Statement[],
    evidence: Evidence[],
    now: Date = new Date(),
  ): Promise<void> {
    try {
      const candidates: Array<{
        description: string;
        targetId: string;
        actionKey: ActionKey;
      }> = [];
      const seen = new Set<string>();

      for (const item of evidence) {
        const actionKey = actionKeyForKind(item.kind);
        if (!actionKey) continue;
        const prefix = ACTION_REF_PREFIX[actionKey];
        if (!item.ref.startsWith(prefix)) continue;
        const targetId = item.ref.slice(prefix.length);
        if (!targetId) continue;
        const dedupeKey = `${actionKey}|${targetId}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        const statement = statements.find((candidate) =>
          candidate.evidenceRefs.includes(item.ref),
        );
        candidates.push({
          description: statement?.text ?? item.summary,
          targetId,
          actionKey,
        });
      }
      if (candidates.length === 0) return;

      const alive = await this.prisma.aiRecommendation.findMany({
        where: {
          tenantId,
          branchId,
          OR: [
            { status: 'PENDING', expiresAt: { gt: now } },
            { status: 'EXECUTING' },
          ],
        },
        take: 50,
        select: { actionData: true, actionKey: true },
      });
      const aliveKeys = new Set(
        alive.map((row) => {
          const data = this.parseActionData(row.actionData, row.actionKey);
          return data ? `${data.actionKey}|${this.targetIdOf(data)}` : '';
        }),
      );

      for (const candidate of candidates) {
        const dedupeKey = `${candidate.actionKey}|${candidate.targetId}`;
        if (aliveKeys.has(dedupeKey)) continue;
        const actionData = await this.snapshotActionData(
          tenantId,
          branchId,
          decisionId,
          candidate,
        );
        if (!actionData) continue;
        const reservationKey = this.usageKey('recommendation', [
          tenantId,
          branchId,
          decisionId,
          dedupeKey,
        ]);
        await this.prisma.$transaction(async (tx) => {
          const reservation = await this.usage.reserveWithin(tx, {
            tenantId,
            branchId,
            metric: AI_RECOMMENDATIONS_METRIC,
            reservationKey,
            quantity: 1,
            expiresAt: new Date(now.getTime() + AI_USAGE_RESERVATION_TTL_MS),
          });
          if (reservation.status === 'FINALIZED') return;

          const duplicate = await tx.aiRecommendation.findFirst({
            where: {
              tenantId,
              branchId,
              dedupeKey,
              OR: [
                { status: 'PENDING', expiresAt: { gt: now } },
                { status: 'EXECUTING' },
              ],
            },
            select: { id: true },
          });
          if (duplicate) {
            await this.usage.releaseWithin(
              tx,
              tenantId,
              AI_RECOMMENDATIONS_METRIC,
              reservationKey,
            );
            return;
          }

          const created = await tx.aiRecommendation.create({
            data: {
              tenantId,
              branchId,
              type: 'GENERAL',
              title: ACTION_CATALOG[candidate.actionKey].label,
              description: candidate.description,
              actionKey: candidate.actionKey,
              actionData,
              dedupeKey,
              status: 'PENDING',
              expiresAt: new Date(
                now.getTime() + RECOMMENDATION_TTL_MIN * 60_000,
              ),
            },
          });
          // A3: o funil de exposição nasce na MESMA transação da recomendação.
          await this.exposure?.recordEligibleWithin(tx, {
            tenantId,
            branchId,
            recommendationId: created.id,
            decisionLogId: decisionId,
            metricKey: candidate.actionKey,
            now,
          });
          const finalized = await this.usage.finalizeWithin(
            tx,
            tenantId,
            AI_RECOMMENDATIONS_METRIC,
            reservationKey,
            1,
            { recommendationId: created.id },
          );
          if (finalized.expired) {
            throw new ConflictException('A reserva de recomendacao expirou.');
          }
        });
        aliveKeys.add(dedupeKey);
      }
    } catch (error) {
      this.logger.warn(
        JSON.stringify({
          event: 'ai_action_materialization_failed',
          tenantRef: opaqueOperationalRef(tenantId),
          branchRef: opaqueOperationalRef(branchId),
          ...safeErrorDescriptor(error),
        }),
      );
    }
  }

  /** PENDING vivas (expira as vencidas). SÓ ações do catálogo executável —
   *  nada cosmético: todo botão "Aplicar" que aparece REALMENTE executa. */
  async pending(tenantId: string, branchId: string, now: Date = new Date()) {
    await this.prisma.aiRecommendation.updateMany({
      where: { tenantId, branchId, status: 'PENDING', expiresAt: { lte: now } },
      data: { status: 'EXPIRED' },
    });
    const rows = await this.prisma.aiRecommendation.findMany({
      where: {
        tenantId,
        branchId,
        status: 'PENDING',
        actionKey: { in: Object.keys(ACTION_CATALOG) },
      },
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: {
        id: true,
        title: true,
        description: true,
        actionKey: true,
        actionData: true,
        status: true,
        expiresAt: true,
        createdAt: true,
      },
    });
    // A3: servidas ao operador = expostas (best-effort, nunca bloqueia).
    await this.exposure?.markExposed(
      tenantId,
      branchId,
      rows.map((row) => row.id),
      now,
    );
    return rows;
  }

  /**
   * Leitura pura para agentes e outros consumidores internos. Diferente de
   * `pending`, esta sonda nao expira linhas nem registra exposicao: consultar
   * contexto para uma resposta nao equivale a mostrar o card ao operador.
   */
  async peekPending(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
  ) {
    return this.prisma.aiRecommendation.findMany({
      where: {
        tenantId,
        branchId,
        status: 'PENDING',
        expiresAt: { gt: now },
        actionKey: { in: Object.keys(ACTION_CATALOG) },
      },
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: {
        id: true,
        title: true,
        description: true,
        actionKey: true,
        actionData: true,
        status: true,
        expiresAt: true,
        createdAt: true,
      },
    });
  }

  /**
   * Expiracao global executada pelo job fenced de outcomes. Separar esta
   * transicao de `peekPending` impede que uma leitura de contexto altere estado
   * ou seja contabilizada como exposicao ao operador.
   */
  async expireDueRecommendations(
    now: Date = new Date(),
    backgroundExecution?: BackgroundJobLeaseExecutionContext,
  ): Promise<number> {
    backgroundExecution?.signal.throwIfAborted();
    const result = await this.prisma.$transaction(async (tx) => {
      await backgroundExecution?.assertOwnedWithin(tx);
      backgroundExecution?.signal.throwIfAborted();
      return tx.aiRecommendation.updateMany({
        // This is an intentional cross-tenant sweep, executed only inside the
        // allowlisted background-job SystemScope. Keep tenant membership
        // explicit for the runtime/static tenant-scoping contracts.
        where: {
          tenantId: { not: '' },
          status: 'PENDING',
          expiresAt: { lte: now },
        },
        data: { status: 'EXPIRED' },
      });
    });
    return result.count;
  }

  async apply(user: JwtPayload, recommendationId: string) {
    const branchId = this.requireBranch(user);
    const { recommendation, data, catalog } = await this.loadExecutable(
      user.tenantId,
      branchId,
      recommendationId,
    );
    await this.requireUserPermission(user, catalog.permission);

    if (recommendation.status === 'APPLIED') {
      return this.existingReceipt(recommendation.id);
    }

    const claim = await this.claimExecution(
      recommendation,
      data,
      user.sub,
      false,
    );
    if (!claim.claimed) {
      return this.existingReceipt(recommendation.id);
    }
    const execution = claim.execution;

    try {
      await this.execute(user, data, execution);
      await this.completeExecution({
        execution,
        recommendationId: recommendation.id,
        data,
        actorId: user.sub,
        auditAction: 'ai.recommendation.apply',
        recovered: false,
      });
    } catch (error) {
      if (await this.isEffectCommitted(execution)) {
        await this.completeExecution({
          execution,
          recommendationId: recommendation.id,
          data,
          actorId: user.sub,
          auditAction: 'ai.action.recovered',
          recovered: true,
        });
      } else {
        await this.failExecution(
          execution.id,
          recommendation.id,
          error,
          execution.leaseToken,
        );
        throw error;
      }
    }
    await this.recordVerdict(user, data.decisionId, 'ACCEPTED', catalog.label);
    await this.exposure?.markAccepted(
      user.tenantId,
      branchId,
      recommendation.id,
      true,
    );

    return {
      id: recommendation.id,
      executionId: execution.id,
      status: 'APPLIED' as const,
      idempotent: false,
    };
  }

  /**
   * Execução AUTÔNOMA (Degrau 2): mesmo caminho do apply manual, porém sem
   * usuário — o ator é o próprio sistema ("ai-autopilot"). A permissão NÃO é
   * de usuário: quem autoriza é o toggle de governança da filial (Autopilot
   * Service já validou antes de ligar). Estado é revalidado no claim/execute.
   */
  async autoApply(
    tenantId: string,
    branchId: string,
    recommendationId: string,
    guard?: AutomatedExecutionGuard,
  ) {
    const { recommendation, data, catalog } = await this.loadExecutable(
      tenantId,
      branchId,
      recommendationId,
    );

    const systemActor = systemUser(tenantId, branchId);

    if (recommendation.status === 'APPLIED') {
      const receipt = await this.existingReceipt(recommendation.id);
      return {
        ...receipt,
        actionKey: data.actionKey,
        targetId: this.targetIdOf(data),
        label: catalog.label,
      };
    }

    const claim = await this.claimExecution(
      recommendation,
      data,
      AUTOPILOT_ACTOR,
      true,
      guard,
    );
    if (!claim.claimed) {
      const receipt = await this.existingReceipt(recommendation.id);
      return {
        ...receipt,
        actionKey: data.actionKey,
        targetId: this.targetIdOf(data),
        label: catalog.label,
      };
    }
    const execution = claim.execution;

    try {
      await this.execute(systemActor, data, execution);
      await this.completeExecution({
        execution,
        recommendationId: recommendation.id,
        data,
        actorId: AUTOPILOT_ACTOR,
        auditAction: 'ai.autopilot.apply',
        recovered: false,
      });
    } catch (error) {
      if (await this.isEffectCommitted(execution)) {
        await this.completeExecution({
          execution,
          recommendationId: recommendation.id,
          data,
          actorId: AUTOPILOT_ACTOR,
          auditAction: 'ai.action.recovered',
          recovered: true,
        });
      } else {
        await this.failExecution(
          execution.id,
          recommendation.id,
          error,
          execution.leaseToken,
        );
        throw error;
      }
    }
    await this.recordVerdict(
      systemActor,
      data.decisionId,
      'ACCEPTED',
      catalog.label,
    );

    return {
      id: recommendation.id,
      executionId: execution.id,
      status: 'APPLIED' as const,
      idempotent: false,
      actionKey: data.actionKey,
      targetId: this.targetIdOf(data),
      label: catalog.label,
    };
  }

  async dismiss(user: JwtPayload, recommendationId: string) {
    const branchId = this.requireBranch(user);
    const { recommendation, data, catalog } = await this.loadExecutable(
      user.tenantId,
      branchId,
      recommendationId,
    );

    const claimed = await this.prisma.aiRecommendation.updateMany({
      where: {
        id: recommendation.id,
        tenantId: user.tenantId,
        branchId,
        status: 'PENDING',
      },
      data: {
        status: 'DISMISSED',
        dismissedBy: user.sub,
        dismissedAt: new Date(),
      },
    });
    if (claimed.count === 0) {
      throw new ConflictException(
        'Recomendação já foi aplicada ou descartada.',
      );
    }

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'ai.recommendation.dismiss',
      entity: 'AiRecommendation',
      entityId: recommendation.id,
      metadata: { actionKey: data.actionKey, targetId: this.targetIdOf(data) },
    });
    await this.recordVerdict(user, data.decisionId, 'REJECTED', catalog.label);
    await this.exposure?.markAccepted(
      user.tenantId,
      branchId,
      recommendation.id,
      false,
    );

    return { id: recommendation.id, status: 'DISMISSED' as const };
  }

  /* ----- internos ----------------------------------------------------------- */

  private async loadExecutable(
    tenantId: string,
    branchId: string,
    recommendationId: string,
  ) {
    const recommendation = await this.prisma.aiRecommendation.findFirst({
      where: {
        id: recommendationId,
        tenantId,
        branchId,
      },
    });
    if (!recommendation) {
      throw new NotFoundException('Recomendação não encontrada.');
    }
    if (
      recommendation.status !== 'PENDING' &&
      recommendation.status !== 'APPLIED'
    ) {
      throw new ConflictException(
        'Recomendação já foi aplicada ou descartada.',
      );
    }
    if (
      recommendation.status === 'PENDING' &&
      recommendation.expiresAt &&
      recommendation.expiresAt <= new Date()
    ) {
      await this.prisma.aiRecommendation.updateMany({
        where: {
          id: recommendation.id,
          tenantId,
          branchId,
          status: 'PENDING',
          expiresAt: { lte: new Date() },
        },
        data: { status: 'EXPIRED' },
      });
      throw new ConflictException('Recomendação expirou — o salão já mudou.');
    }

    const data = this.parseActionData(
      recommendation.actionData,
      recommendation.actionKey,
    );
    const catalog = data ? ACTION_CATALOG[data.actionKey] : null;
    if (!data || !catalog) {
      throw new BadRequestException('Recomendação sem ação executável.');
    }
    return { recommendation, data, catalog };
  }

  private async snapshotActionData(
    tenantId: string,
    branchId: string,
    decisionId: string,
    candidate: { targetId: string; actionKey: ActionKey },
  ): Promise<ActionData | null> {
    const ref = `${ACTION_REF_PREFIX[candidate.actionKey]}${candidate.targetId}`;

    if (candidate.actionKey === 'table.mark_clean') {
      const table = await this.prisma.restaurantTable.findFirst({
        where: {
          id: candidate.targetId,
          tenantId,
          branchId,
          status: 'DIRTY',
          currentSessionId: null,
        },
        select: { updatedAt: true },
      });
      if (!table) return null;
      return {
        tableId: candidate.targetId,
        ref,
        decisionId,
        actionKey: candidate.actionKey,
        expectedTableStatus: 'DIRTY',
        expectedTableUpdatedAt: table.updatedAt.toISOString(),
      };
    }

    if (candidate.actionKey === 'table.request_bill') {
      const session = await this.prisma.tableSession.findFirst({
        where: {
          tenantId,
          branchId,
          tableId: candidate.targetId,
          status: 'OPEN',
        },
        orderBy: { openedAt: 'desc' },
        select: {
          id: true,
          bill: { select: { id: true, status: true, updatedAt: true } },
        },
      });
      if (!session?.bill || session.bill.status !== 'OPEN') return null;
      return {
        tableId: candidate.targetId,
        ref,
        decisionId,
        actionKey: candidate.actionKey,
        tableSessionId: session.id,
        billId: session.bill.id,
        expectedBillStatus: 'OPEN',
        expectedBillUpdatedAt: session.bill.updatedAt.toISOString(),
      };
    }

    if (candidate.actionKey === 'kitchen.prioritize_ticket') {
      // deadline:<id> (streamType OrderItem) → ticket ativo que contém o item.
      const deadline = await this.prisma.operationalDeadline.findFirst({
        where: {
          id: candidate.targetId,
          tenantId,
          status: 'BREACHED',
          streamType: 'OrderItem',
          OR: [{ branchId }, { branchId: null }],
        },
        select: { streamId: true },
      });
      if (!deadline) return null;
      const ticketItem = await this.prisma.kitchenTicketItem.findFirst({
        where: {
          orderItemId: deadline.streamId,
          kitchenTicket: {
            tenantId,
            branchId,
            status: { in: ['OPEN', 'IN_PREPARATION'] },
          },
        },
        select: {
          kitchenTicket: {
            select: {
              id: true,
              status: true,
              updatedAt: true,
              kitchenStation: { select: { type: true } },
            },
          },
        },
      });
      const ticket = ticketItem?.kitchenTicket;
      if (!ticket) return null;
      return {
        ref,
        decisionId,
        actionKey: candidate.actionKey,
        deadlineId: candidate.targetId,
        ticketId: ticket.id,
        ticketScope: ticket.kitchenStation.type === 'BAR' ? 'bar' : 'kitchen',
        expectedTicketStatus: ticket.status as 'OPEN' | 'IN_PREPARATION',
        expectedTicketUpdatedAt: ticket.updatedAt.toISOString(),
      };
    }

    if (candidate.actionKey === 'menu.pause_item') {
      // Só "abacaxi" (dog): pouca saída e margem baixa — pausar é reversível
      // e a decisão final continua sendo o clique de quem tem product.manage.
      const matrix = await this.menuIntel.currentMatrix(tenantId, branchId);
      const entry = matrix?.items.find(
        (item) =>
          item.productId === candidate.targetId &&
          item.classification === 'dog',
      );
      if (!entry) return null;
      const product = await this.prisma.product.findFirst({
        where: {
          id: candidate.targetId,
          tenantId,
          branchId,
          isActive: true,
          isAvailable: true,
        },
        select: { updatedAt: true },
      });
      if (!product) return null;
      return {
        ref,
        decisionId,
        actionKey: candidate.actionKey,
        productId: candidate.targetId,
        expectedAvailable: true,
        expectedProductUpdatedAt: product.updatedAt.toISOString(),
      };
    }

    // inventory.create_purchase_draft — quantidade/custo vêm da previsão viva.
    const forecast = await this.demand.currentForecast(tenantId, branchId);
    const item = forecast?.items.find(
      (entry) =>
        entry.ingredientId === candidate.targetId &&
        entry.risk !== 'ok' &&
        entry.suggestQty > 0,
    );
    if (!item) return null;
    const ingredient = await this.prisma.ingredient.findFirst({
      where: { id: candidate.targetId, tenantId, branchId, isActive: true },
      select: { id: true },
    });
    if (!ingredient) return null;
    return {
      ref,
      decisionId,
      actionKey: 'inventory.create_purchase_draft',
      ingredientId: candidate.targetId,
      quantity: item.suggestQty,
      unitCostCents: Math.max(0, Math.round(item.averageCostCents)),
    };
  }

  /** Alvo canônico do dedupe/journal por tipo de ação. */
  private targetIdOf(data: ActionData): string {
    switch (data.actionKey) {
      case 'table.request_bill':
      case 'table.mark_clean':
        return data.tableId;
      case 'kitchen.prioritize_ticket':
        return data.deadlineId;
      case 'menu.pause_item':
        return data.productId;
      case 'inventory.create_purchase_draft':
        return data.ingredientId;
    }
  }

  private parseActionData(
    value: unknown,
    recommendationActionKey?: string | null,
  ): ActionData | null {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      return null;
    const raw = value as Record<string, unknown>;
    if (
      typeof raw.ref !== 'string' ||
      typeof raw.decisionId !== 'string' ||
      typeof raw.actionKey !== 'string' ||
      !Object.prototype.hasOwnProperty.call(ACTION_CATALOG, raw.actionKey) ||
      (recommendationActionKey && recommendationActionKey !== raw.actionKey)
    ) {
      return null;
    }
    const actionKey = raw.actionKey as ActionKey;

    if (
      actionKey === 'table.mark_clean' ||
      actionKey === 'table.request_bill'
    ) {
      if (
        typeof raw.tableId !== 'string' ||
        raw.ref !== `table:${raw.tableId}`
      ) {
        return null;
      }
      if (actionKey === 'table.mark_clean') {
        if (
          raw.expectedTableStatus !== 'DIRTY' ||
          !this.isIsoDate(raw.expectedTableUpdatedAt)
        ) {
          return null;
        }
        return raw as MarkCleanActionData;
      }
      if (
        typeof raw.tableSessionId === 'string' &&
        raw.tableSessionId.length > 0 &&
        typeof raw.billId === 'string' &&
        raw.billId.length > 0 &&
        raw.expectedBillStatus === 'OPEN' &&
        this.isIsoDate(raw.expectedBillUpdatedAt)
      ) {
        return raw as RequestBillActionData;
      }
      return null;
    }

    if (actionKey === 'kitchen.prioritize_ticket') {
      if (
        typeof raw.deadlineId === 'string' &&
        raw.deadlineId.length > 0 &&
        raw.ref === `deadline:${raw.deadlineId}` &&
        typeof raw.ticketId === 'string' &&
        raw.ticketId.length > 0 &&
        (raw.ticketScope === 'kitchen' || raw.ticketScope === 'bar') &&
        (raw.expectedTicketStatus === 'OPEN' ||
          raw.expectedTicketStatus === 'IN_PREPARATION') &&
        this.isIsoDate(raw.expectedTicketUpdatedAt)
      ) {
        return raw as PrioritizeTicketActionData;
      }
      return null;
    }

    if (actionKey === 'menu.pause_item') {
      if (
        typeof raw.productId === 'string' &&
        raw.productId.length > 0 &&
        raw.ref === `menu:${raw.productId}` &&
        raw.expectedAvailable === true &&
        this.isIsoDate(raw.expectedProductUpdatedAt)
      ) {
        return raw as PauseMenuItemActionData;
      }
      return null;
    }

    if (
      typeof raw.ingredientId === 'string' &&
      raw.ingredientId.length > 0 &&
      raw.ref === `stock:${raw.ingredientId}` &&
      typeof raw.quantity === 'number' &&
      Number.isFinite(raw.quantity) &&
      raw.quantity > 0 &&
      typeof raw.unitCostCents === 'number' &&
      Number.isInteger(raw.unitCostCents) &&
      raw.unitCostCents >= 0
    ) {
      return raw as PurchaseDraftActionData;
    }
    return null;
  }

  private isIsoDate(value: unknown): value is string {
    return typeof value === 'string' && !Number.isNaN(Date.parse(value));
  }

  private executionKey(recommendationId: string): string {
    return `ai-recommendation:${recommendationId}:v2`;
  }

  private hashPreconditions(data: ActionData): string {
    return createHash('sha256').update(JSON.stringify(data)).digest('hex');
  }

  private usageKey(kind: string, identities: string[]): string {
    const digest = createHash('sha256')
      .update(identities.join('\u0000'))
      .digest('hex');
    return `ai-${kind}:${digest}`;
  }

  private actionTarget(data: ActionData) {
    switch (data.actionKey) {
      case 'table.request_bill':
        return { targetType: 'Bill', targetId: data.billId };
      case 'table.mark_clean':
        return { targetType: 'RestaurantTable', targetId: data.tableId };
      case 'kitchen.prioritize_ticket':
        return { targetType: 'KitchenTicket', targetId: data.ticketId };
      case 'menu.pause_item':
        return { targetType: 'Product', targetId: data.productId };
      case 'inventory.create_purchase_draft':
        return { targetType: 'Ingredient', targetId: data.ingredientId };
    }
  }

  private async existingReceipt(recommendationId: string) {
    const execution = await this.prisma.aiActionExecution.findUnique({
      where: { executionKey: this.executionKey(recommendationId) },
      select: { id: true, status: true, result: true },
    });
    if (execution && execution.status !== 'SUCCEEDED') {
      throw new ConflictException(
        'A execução da recomendação ainda não foi concluída.',
      );
    }
    return {
      id: recommendationId,
      executionId: execution?.id ?? null,
      status: 'APPLIED' as const,
      idempotent: true,
      result: execution?.result ?? null,
    };
  }

  /**
   * Cria o journal e move recomendação + execução para EXECUTING na mesma
   * transação. O recommendation id é a chave idempotente do comando.
   */
  private async claimExecution(
    recommendation: {
      id: string;
      tenantId: string;
      branchId: string;
    },
    data: ActionData,
    actorId: string,
    automated: boolean,
    automatedGuard?: AutomatedExecutionGuard,
  ) {
    const now = new Date();
    const executionKey = this.executionKey(recommendation.id);
    const preconditionHash = this.hashPreconditions(data);
    const target = this.actionTarget(data);

    return this.prisma.$transaction(async (tx) => {
      if (automated) {
        await automatedGuard?.(tx);
      }
      const reservationKey = this.usageKey('execution', [
        recommendation.tenantId,
        recommendation.branchId,
        executionKey,
      ]);
      const execution = await tx.aiActionExecution.upsert({
        where: { executionKey },
        create: {
          executionKey,
          recommendationId: recommendation.id,
          tenantId: recommendation.tenantId,
          branchId: recommendation.branchId,
          actionKey: data.actionKey,
          actionVersion: 2,
          policyVersion: AI_ACTION_POLICY_VERSION,
          ...target,
          preconditionHash,
          actorId,
          automated,
        },
        update: {},
      });

      if (
        execution.tenantId !== recommendation.tenantId ||
        execution.branchId !== recommendation.branchId ||
        execution.recommendationId !== recommendation.id ||
        execution.actionKey !== data.actionKey ||
        execution.preconditionHash !== preconditionHash ||
        execution.targetType !== target.targetType ||
        execution.targetId !== target.targetId
      ) {
        throw new ConflictException(
          'O journal não corresponde à precondição desta recomendação.',
        );
      }

      if (execution.status === 'SUCCEEDED') {
        return { claimed: false as const, execution };
      }
      const reservation = await this.usage.reserveWithin(tx, {
        tenantId: recommendation.tenantId,
        branchId: recommendation.branchId,
        metric: AI_EXECUTIONS_METRIC,
        reservationKey,
        quantity: 1,
        expiresAt: new Date(now.getTime() + AI_USAGE_RESERVATION_TTL_MS),
      });
      if (
        execution.status !== 'PENDING' &&
        execution.status !== 'FAILED_RETRYABLE'
      ) {
        throw new ConflictException(
          'A recomendação já possui execução em andamento.',
        );
      }
      if (
        execution.attempts >= AI_ACTION_MAX_ATTEMPTS ||
        (execution.status === 'FAILED_RETRYABLE' &&
          execution.nextAttemptAt &&
          execution.nextAttemptAt > now)
      ) {
        throw new ConflictException(
          'A execução aguarda backoff ou atingiu o limite de tentativas.',
        );
      }

      const leaseToken = randomUUID();
      const leaseExpiresAt = new Date(now.getTime() + AI_ACTION_LEASE_MS);

      const recommendationClaim = await tx.aiRecommendation.updateMany({
        where: {
          id: recommendation.id,
          tenantId: recommendation.tenantId,
          branchId: recommendation.branchId,
          status: 'PENDING',
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
        data: { status: 'EXECUTING' },
      });
      if (recommendationClaim.count !== 1) {
        throw new ConflictException(
          'Recomendação já foi aplicada ou descartada.',
        );
      }

      const executionClaim = await tx.aiActionExecution.updateMany({
        where: {
          id: execution.id,
          attempts: { lt: AI_ACTION_MAX_ATTEMPTS },
          OR: [
            { status: 'PENDING' },
            {
              status: 'FAILED_RETRYABLE',
              OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
            },
          ],
        },
        data: {
          status: 'CLAIMED',
          actorId,
          automated,
          claimedAt: now,
          heartbeatAt: now,
          leaseToken,
          leaseExpiresAt,
          effectCommittedAt: null,
          finishedAt: null,
          nextAttemptAt: null,
          errorCode: null,
          errorMessage: null,
          attempts: { increment: 1 },
        },
      });
      if (executionClaim.count !== 1) {
        throw new ConflictException(
          'A recomendação já possui execução em andamento.',
        );
      }

      const claimedExecution = await tx.aiActionExecution.update({
        where: { id: execution.id },
        data: { status: 'EXECUTING', heartbeatAt: new Date() },
      });
      if (reservation.status !== 'FINALIZED') {
        const finalized = await this.usage.finalizeWithin(
          tx,
          recommendation.tenantId,
          AI_EXECUTIONS_METRIC,
          reservationKey,
          1,
          { executionId: claimedExecution.id },
        );
        if (finalized.expired) {
          throw new ConflictException('A reserva de execucao expirou.');
        }
      }
      return { claimed: true as const, execution: claimedExecution };
    });
  }

  private async completeExecution(
    input: {
      execution: ExecutionContext;
      recommendationId: string;
      data: ActionData;
      actorId: string;
      auditAction: string;
      recovered: boolean;
      verdict?: { actor: JwtPayload; label: string };
    },
    backgroundExecution?: BackgroundJobLeaseExecutionContext,
  ): Promise<boolean> {
    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      await backgroundExecution?.assertOwnedWithin(tx);
      backgroundExecution?.signal.throwIfAborted();
      const completed = await tx.aiActionExecution.updateMany({
        where: {
          id: input.execution.id,
          status: 'EXECUTING',
          leaseToken: input.execution.leaseToken,
          effectCommittedAt: { not: null },
        },
        data: {
          status: 'SUCCEEDED',
          heartbeatAt: now,
          leaseToken: null,
          leaseExpiresAt: null,
          finishedAt: now,
          nextAttemptAt: null,
          errorCode: null,
          errorMessage: null,
          result: {
            actionKey: input.data.actionKey,
            ...this.actionTarget(input.data),
            recovered: input.recovered,
          },
        },
      });

      if (completed.count === 0) {
        const current = await tx.aiActionExecution.findUnique({
          where: { id: input.execution.id },
          select: { status: true },
        });
        if (current?.status === 'SUCCEEDED') return false;
        throw new ConflictException('Execução não está em estado finalizável.');
      }

      const recommendation = await tx.aiRecommendation.updateMany({
        where: {
          id: input.recommendationId,
          tenantId: input.execution.tenantId,
          branchId: input.execution.branchId,
          status: 'EXECUTING',
        },
        data: {
          status: 'APPLIED',
          appliedBy: input.actorId,
          appliedAt: now,
        },
      });
      if (recommendation.count !== 1) {
        throw new ConflictException(
          'Recomendação não está em estado finalizável.',
        );
      }

      await tx.auditLog.create({
        data: {
          tenantId: input.execution.tenantId,
          branchId: input.execution.branchId,
          userId: input.actorId === AUTOPILOT_ACTOR ? null : input.actorId,
          action: input.auditAction,
          entity: 'AiActionExecution',
          entityId: input.execution.id,
          metadata: {
            recommendationId: input.recommendationId,
            actionKey: input.data.actionKey,
            targetId: this.targetIdOf(input.data),
            decisionId: input.data.decisionId,
            recovered: input.recovered,
            policyVersion: AI_ACTION_POLICY_VERSION,
          },
        },
      });

      // A3: executed marca na MESMA transação que finaliza o journal.
      await this.exposure?.markExecutedWithin(tx, {
        tenantId: input.execution.tenantId,
        branchId: input.execution.branchId,
        recommendationId: input.recommendationId,
        now,
      });

      await this.domainEvents.appendWithin(tx, {
        tenantId: input.execution.tenantId,
        branchId: input.execution.branchId,
        aggregateType: 'AiActionExecution',
        aggregateId: input.execution.id,
        correlationId: input.recommendationId,
        causationId: input.data.decisionId,
        eventType: 'ai.action.succeeded',
        payload: {
          executionId: input.execution.id,
          recommendationId: input.recommendationId,
          actionKey: input.data.actionKey,
          ...this.actionTarget(input.data),
          recovered: input.recovered,
        },
        metadata: {
          source: 'ActionService.completeExecution',
          policyVersion: AI_ACTION_POLICY_VERSION,
          automated: input.execution.automated,
        },
        createdBy: input.actorId,
      });

      if (input.verdict) {
        await this.recordVerdictWithin(
          tx,
          input.verdict.actor,
          input.data.decisionId,
          'ACCEPTED',
          input.verdict.label,
        );
      }

      return true;
    });
  }

  private async isEffectCommitted(
    execution: ExecutionContext,
  ): Promise<boolean> {
    if (!execution.leaseToken) return false;
    const committed = await this.prisma.aiActionExecution.findFirst({
      where: {
        id: execution.id,
        tenantId: execution.tenantId,
        branchId: execution.branchId,
        leaseToken: execution.leaseToken,
        effectCommittedAt: { not: null },
      },
      select: { id: true },
    });
    return Boolean(committed);
  }

  private async failExecution(
    executionId: string,
    recommendationId: string,
    error: unknown,
    expectedLeaseToken?: string | null,
    backgroundExecution?: BackgroundJobLeaseExecutionContext,
  ): Promise<void> {
    const actionErrorIsTerminal = this.isTerminalActionError(error);
    const now = new Date();
    const message = (
      error instanceof Error ? error.message : String(error)
    ).slice(0, AI_ACTION_ERROR_MAX_LENGTH);
    const errorCode = error instanceof Error ? error.name : 'UNKNOWN_ERROR';

    await this.prisma.$transaction(async (tx) => {
      await backgroundExecution?.assertOwnedWithin(tx);
      backgroundExecution?.signal.throwIfAborted();
      const execution = await tx.aiActionExecution.findUnique({
        where: { id: executionId },
        select: { attempts: true },
      });
      const terminal =
        actionErrorIsTerminal ||
        (execution?.attempts ?? AI_ACTION_MAX_ATTEMPTS) >=
          AI_ACTION_MAX_ATTEMPTS;
      const failed = await tx.aiActionExecution.updateMany({
        where: {
          id: executionId,
          status: { in: ['CLAIMED', 'EXECUTING'] },
          effectCommittedAt: null,
          ...(expectedLeaseToken ? { leaseToken: expectedLeaseToken } : {}),
        },
        data: {
          status: terminal ? 'FAILED_TERMINAL' : 'FAILED_RETRYABLE',
          heartbeatAt: now,
          leaseToken: null,
          leaseExpiresAt: null,
          finishedAt: terminal ? now : null,
          nextAttemptAt: terminal
            ? null
            : new Date(now.getTime() + AI_ACTION_RETRY_DELAY_MS),
          errorCode,
          errorMessage: message,
        },
      });
      if (failed.count !== 1) return;
      await tx.aiRecommendation.updateMany({
        where: { id: recommendationId, status: 'EXECUTING' },
        data: { status: terminal ? 'EXPIRED' : 'PENDING' },
      });
    });
  }

  private isTerminalActionError(error: unknown): boolean {
    return (
      error instanceof BadRequestException ||
      error instanceof ConflictException ||
      error instanceof ForbiddenException ||
      error instanceof NotFoundException
    );
  }

  /**
   * Recupera claims órfãos. Se o pós-estado prova que o comando fez commit,
   * finaliza o journal sem repetir o efeito; caso contrário libera para retry.
   */
  async recoverStaleExecutions(
    now: Date = new Date(),
    backgroundExecution?: BackgroundJobLeaseExecutionContext,
  ): Promise<number> {
    backgroundExecution?.signal.throwIfAborted();
    const staleBefore = new Date(now.getTime() - AI_ACTION_STALE_MS);
    const stale = await this.prisma.aiActionExecution.findMany({
      where: {
        status: { in: ['CLAIMED', 'EXECUTING'] },
        heartbeatAt: { lte: staleBefore },
        leaseExpiresAt: { lte: now },
      },
      orderBy: { heartbeatAt: 'asc' },
      take: 50,
      include: {
        recommendation: {
          select: { actionData: true, actionKey: true },
        },
      },
    });

    let recovered = 0;
    let failed = 0;
    for (const execution of stale) {
      backgroundExecution?.signal.throwIfAborted();
      try {
        const data = this.parseActionData(
          execution.recommendation.actionData,
          execution.recommendation.actionKey,
        );
        if (!data) {
          const invalidData = new BadRequestException(
            'Execução órfã possui actionData inválido.',
          );
          await this.failExecution(
            execution.id,
            execution.recommendationId,
            invalidData,
            execution.leaseToken,
            backgroundExecution,
          );
          failed += 1;
          this.logRecoveryFailure(execution.id, invalidData);
          continue;
        }

        if (execution.effectCommittedAt) {
          const actorId = execution.actorId ?? AUTOPILOT_ACTOR;
          const verdictActor =
            actorId === AUTOPILOT_ACTOR
              ? systemUser(execution.tenantId, execution.branchId)
              : {
                  sub: actorId,
                  tenantId: execution.tenantId,
                  branchId: execution.branchId,
                  email: 'recovered-action@system',
                  authVersion: 1,
                };
          const completed = await this.completeExecution(
            {
              execution,
              recommendationId: execution.recommendationId,
              data,
              actorId,
              auditAction: 'ai.action.recovered',
              recovered: true,
              verdict: {
                actor: verdictActor,
                label: ACTION_CATALOG[data.actionKey].label,
              },
            },
            backgroundExecution,
          );
          if (completed) {
            recovered += 1;
          }
        } else {
          await this.failExecution(
            execution.id,
            execution.recommendationId,
            new Error(
              'Lease expirou sem marcador atômico de efeito; liberado para retry.',
            ),
            execution.leaseToken,
            backgroundExecution,
          );
        }
      } catch (error) {
        backgroundExecution?.signal.throwIfAborted();
        failed += 1;
        this.logRecoveryFailure(execution.id, error);
      }
    }
    if (failed > 0) {
      throw new ActionRecoveryError({
        recoveredExecutions: recovered,
        failed,
      });
    }
    return recovered;
  }

  private logRecoveryFailure(executionId: string, error: unknown): void {
    this.logger.error(
      JSON.stringify({
        event: 'ai_action_recovery_item_failed',
        executionRef: opaqueOperationalRef(executionId),
        ...safeErrorDescriptor(error),
      }),
    );
  }

  private requireBranch(user: JwtPayload): string {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa.');
    }
    return user.branchId;
  }

  /** Mesma resolução de permissão do PermissionGuard (JWT não carrega perms). */
  private async requireUserPermission(user: JwtPayload, permission: string) {
    const authUser = await this.users.findAuthUserById(user.sub);
    if (
      !authUser ||
      authUser.tenantId !== user.tenantId ||
      authUser.branchId !== user.branchId ||
      authUser.authVersion !== user.authVersion ||
      !authUser.permissions.includes(permission)
    ) {
      throw new ForbiddenException(`Ação exige a permissão "${permission}".`);
    }
  }

  /** Executa pela via REAL — as regras dos serviços continuam valendo. */
  private async execute(
    user: JwtPayload,
    data: ActionData,
    execution: ExecutionContext,
  ): Promise<void> {
    const branchId = this.requireBranch(user);
    if (!execution.leaseToken) {
      throw new ConflictException('Execução sem lease válido.');
    }
    const actionLease = {
      executionId: execution.id,
      leaseToken: execution.leaseToken,
    };

    if (data.actionKey === 'table.mark_clean') {
      const table = await this.prisma.restaurantTable.findFirst({
        where: {
          id: data.tableId,
          tenantId: user.tenantId,
          branchId,
        },
        select: { status: true, currentSessionId: true, updatedAt: true },
      });
      if (
        table?.status !== data.expectedTableStatus ||
        table.currentSessionId !== null ||
        table.updatedAt.toISOString() !== data.expectedTableUpdatedAt
      ) {
        throw new BadRequestException(
          'A ocorrência de limpeza mudou desde a recomendação.',
        );
      }
      await this.tables.updateStatus(
        user,
        data.tableId,
        {
          status: 'AVAILABLE',
          reason: 'Recomendação da IA aplicada: mesa limpa e liberada',
        },
        actionLease,
      );
      return;
    }

    if (data.actionKey === 'table.request_bill') {
      const session = await this.prisma.tableSession.findFirst({
        where: {
          id: data.tableSessionId,
          tenantId: user.tenantId,
          branchId,
          tableId: data.tableId,
          status: 'OPEN',
        },
        select: {
          bill: {
            select: { id: true, status: true, updatedAt: true },
          },
        },
      });
      if (
        !session?.bill ||
        session.bill.id !== data.billId ||
        session.bill.status !== data.expectedBillStatus ||
        session.bill.updatedAt.toISOString() !== data.expectedBillUpdatedAt
      ) {
        throw new BadRequestException(
          'A sessão ou a conta mudou desde a recomendação.',
        );
      }
      await this.bills.requestPayment(
        user,
        data.billId,
        {
          note: 'Fechamento solicitado via recomendação da IA (mapa do salão)',
        },
        actionLease,
      );
      return;
    }

    if (data.actionKey === 'kitchen.prioritize_ticket') {
      const ticket = await this.prisma.kitchenTicket.findFirst({
        where: {
          id: data.ticketId,
          tenantId: user.tenantId,
          branchId,
        },
        select: { status: true, updatedAt: true },
      });
      if (
        ticket?.status !== data.expectedTicketStatus ||
        ticket.updatedAt.toISOString() !== data.expectedTicketUpdatedAt
      ) {
        throw new BadRequestException(
          'O ticket mudou desde a recomendação — a fila já se moveu.',
        );
      }
      await this.kitchen.prioritizeTicket(
        user,
        data.ticketScope,
        data.ticketId,
        { note: 'Recomendação da IA aplicada: preparo priorizado' },
        actionLease,
      );
      return;
    }

    if (data.actionKey === 'menu.pause_item') {
      const product = await this.prisma.product.findFirst({
        where: {
          id: data.productId,
          tenantId: user.tenantId,
          branchId,
        },
        select: { isAvailable: true, updatedAt: true },
      });
      if (
        product?.isAvailable !== data.expectedAvailable ||
        product.updatedAt.toISOString() !== data.expectedProductUpdatedAt
      ) {
        throw new BadRequestException('O produto mudou desde a recomendação.');
      }
      await this.products.updateAvailability(
        user,
        data.productId,
        { isAvailable: false },
        actionLease,
      );
      return;
    }

    if (data.actionKey === 'inventory.create_purchase_draft') {
      await this.procurement.createPurchaseOrder(
        user,
        {
          items: [
            {
              ingredientId: data.ingredientId,
              quantity: data.quantity,
              unitCostCents: data.unitCostCents,
            },
          ],
          notes:
            'Rascunho gerado pela IA a partir da previsão de ruptura de estoque',
        },
        { status: 'DRAFT', actionLease },
      );
      return;
    }

    throw new BadRequestException('Ação desconhecida.');
  }

  /** Apply/dismiss viram veredito de aprendizado na decisão de origem. */
  private async recordVerdictWithin(
    client: Prisma.TransactionClient | PrismaService,
    user: JwtPayload,
    decisionId: string,
    verdict: 'ACCEPTED' | 'REJECTED',
    label: string,
  ): Promise<void> {
    const branchId = this.requireBranch(user);
    const decision = await client.aiDecisionLog.findFirst({
      where: { id: decisionId, tenantId: user.tenantId, branchId },
      select: { id: true },
    });
    if (!decision) return;
    const auto = user.sub === AUTOPILOT_ACTOR;
    await client.aiFeedback.create({
      data: {
        tenantId: user.tenantId,
        branchId,
        decisionLogId: decisionId,
        verdict,
        note:
          verdict === 'REJECTED'
            ? `Ação descartada: ${label}`
            : auto
              ? `Ação aplicada pelo piloto automático: ${label}`
              : `Ação aplicada com 1 clique: ${label}`,
        createdBy: user.sub,
      },
    });
  }

  private async recordVerdict(
    user: JwtPayload,
    decisionId: string,
    verdict: 'ACCEPTED' | 'REJECTED',
    label: string,
  ) {
    try {
      await this.recordVerdictWithin(
        this.prisma,
        user,
        decisionId,
        verdict,
        label,
      );
    } catch (error) {
      this.logger.warn(
        JSON.stringify({
          event: 'ai_action_verdict_failed',
          decisionRef: opaqueOperationalRef(decisionId),
          ...safeErrorDescriptor(error),
        }),
      );
    }
  }
}
