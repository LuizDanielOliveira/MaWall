import { NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { systemDomainActor } from '../auth/domain-actor';
import type { PrismaService } from '../database/prisma.service';
import {
  lockBillForUpdate,
  lockDeliveryForUpdate,
} from '../database/transaction-locks';
import { passReleaseVerdict } from '../kitchen/pass-release-policy';
import {
  DeliveryPhysicalCompletion,
  type PhysicalEffectsOutcome,
} from './physical-completion';

/**
 * O REPARO DO LEGADO DA CONCLUSAO FISICA (V3-PHY08, 27/09/2026).
 *
 * Antes da V3 o "Entreguei" do motoboy gravava `DELIVERED` e parava ai: pedido,
 * itens, comanda e estoque `ON_ITEM_DELIVERED` esperavam a baixa ou o Recolher.
 * As entregas relatadas que nunca foram acertadas (caixa fechado, "nao
 * recebido") ficaram assim — entregues ao cliente e PRONTAS por dentro. Este
 * runner as encontra e aplica o MESMO nucleo do toque, com o sistema como
 * autor (`system:delivery-physical-repair`).
 *
 * TRES REGRAS, e sao elas que tornam o reparo seguro de rodar em producao:
 *
 *   1. DRY-RUN E O PADRAO. Ele explica, entrega a entrega, o que faria — e o
 *      "faria" e literal: o nucleo roda dentro de uma transacao que e DESFEITA
 *      no fim (e os avisos adiados sao descartados). Nenhuma linha fica.
 *   2. O REPARO NUNCA ESCREVE `DeliveryOrder`. A hora fisica, os carimbos, a
 *      versao e o dinheiro da entrega continuam byte a byte como estavam.
 *      Comandas e itens recebem a hora FISICA (`DeliveryOrder.deliveredAt`);
 *      o movimento de estoque nasce com a hora do PROCESSAMENTO, e o evento
 *      `delivery.physical_effects.applied` registra as duas.
 *   3. IDEMPOTENTE. Uma segunda execucao nao encontra nada a fazer: o
 *      predicado de pendencia e o do nucleo, e o nucleo nao baixa item ja
 *      baixado nem conclui o que ja concluiu.
 *
 * Elegivel: entrega `DELIVERED`, com hora fisica, com EVIDENCIA do fato (relato
 * do motoboy ou baixa do operador), pedido da loja publica de entrega nao
 * cancelado, e algo pendente. O relatorio tambem LISTA o que ficou de fora e
 * por que (`SKIP_*`), sem dado pessoal: ids, codigo da entrega e contagens.
 */
export type RepairPlan =
  | 'APPLY'
  | 'PENDING_STOCK_FLOOR'
  | 'PENDING_INGREDIENT_UNAVAILABLE'
  | 'SKIP_NOTHING_TO_DO'
  | 'SKIP_OUT_OF_AUTHORITY'
  | 'SKIP_NO_PHYSICAL_TIME'
  | 'SKIP_NO_EVIDENCE'
  | 'SKIP_ORDER_CANCELLED'
  | 'SKIP_BLOCKED_LIVE_PRODUCTION';

export type RepairReportRow = {
  deliveryId: string;
  deliveryCode: string;
  orderId: string;
  branchId: string;
  evidence: 'COURIER_REPORT' | 'SETTLEMENT' | null;
  physicalDeliveredAt: string | null;
  counts: {
    readyTickets: number;
    readyItems: number;
    liveItems: number;
    dueUnconsumedItems: number;
    existingSaleMovements: number;
    /** Ja ha baixa no razao para parte dos itens: as linhas que faltam entram. */
    partialLedger: boolean;
  };
  orderStatusFrom: string;
  plan: RepairPlan;
  /** O que o nucleo fez (apply) ou faria (dry-run). */
  effect: {
    concludedTickets: number;
    concludedItems: number;
    orderStatusTo: string | null;
    consumedItems: number;
    pendingReason: string | null;
  } | null;
  applied: boolean;
};

export type RepairReport = {
  mode: 'dry-run' | 'apply';
  tenantId: string;
  deliveredBefore: string;
  processedAt: string;
  branches: number;
  candidates: number;
  applied: number;
  totals: Partial<Record<RepairPlan, number>>;
  rows: RepairReportRow[];
};

export type RepairOptions = {
  mode: 'dry-run' | 'apply';
  tenantId: string;
  /** Obrigatorio e IGUAL a `tenantId` no modo apply. */
  confirmTenant?: string | null;
  deliveredBefore: Date;
  max: number;
};

type CandidateRow = {
  deliveryId: string;
  code: string;
  orderId: string;
  deliveredAt: Date | null;
  courierReportedDeliveredAt: Date | null;
  settledAt: Date | null;
  origin: string;
  channel: string;
  orderStatus: string;
  readyTickets: number;
  readyItems: number;
  liveItems: number;
  dueUnconsumedItems: number;
  saleMovements: number;
};

type ApplyResult =
  | { kind: 'SKIPPED'; plan: RepairPlan }
  | { kind: 'APPLIED'; outcome: PhysicalEffectsOutcome };

export const REPAIR_ACTOR_NAME = 'delivery-physical-repair';
const MAX_REPAIR_ROWS = 2_000;

/** Sentinela que desfaz a transacao da simulacao do dry-run. */
class DryRunRollback extends Error {
  constructor(readonly outcome: PhysicalEffectsOutcome) {
    super('DRY_RUN_ROLLBACK');
    this.name = 'DryRunRollback';
  }
}

export class DeliveryPhysicalRepairRunner {
  constructor(
    private readonly prisma: PrismaService,
    private readonly physical: DeliveryPhysicalCompletion,
  ) {}

  async run(options: RepairOptions): Promise<RepairReport> {
    if (
      options.mode === 'apply' &&
      options.confirmTenant !== options.tenantId
    ) {
      throw new Error(
        'O modo apply exige --confirm-tenant igual ao tenant do reparo.',
      );
    }
    const max = Math.max(1, Math.min(options.max, MAX_REPAIR_ROWS));
    const branches = await this.prisma.branch.findMany({
      where: { tenantId: options.tenantId },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    const rows: RepairReportRow[] = [];
    for (const branch of branches) {
      if (rows.length >= max) break;
      const candidates = await this.findCandidates(
        options.tenantId,
        branch.id,
        options.deliveredBefore,
        max - rows.length,
      );
      for (const candidate of candidates) {
        rows.push(
          await this.handle(options, options.tenantId, branch.id, candidate),
        );
      }
    }
    const totals: Partial<Record<RepairPlan, number>> = {};
    for (const row of rows) totals[row.plan] = (totals[row.plan] ?? 0) + 1;
    return {
      mode: options.mode,
      tenantId: options.tenantId,
      deliveredBefore: options.deliveredBefore.toISOString(),
      processedAt: new Date().toISOString(),
      branches: branches.length,
      candidates: rows.length,
      applied: rows.filter((row) => row.applied).length,
      totals,
      rows,
    };
  }

  private async handle(
    options: RepairOptions,
    tenantId: string,
    branchId: string,
    candidate: CandidateRow,
  ): Promise<RepairReportRow> {
    const base: RepairReportRow = {
      deliveryId: candidate.deliveryId,
      deliveryCode: candidate.code,
      orderId: candidate.orderId,
      branchId,
      evidence: evidenceOf(candidate),
      physicalDeliveredAt: candidate.deliveredAt?.toISOString() ?? null,
      counts: {
        readyTickets: candidate.readyTickets,
        readyItems: candidate.readyItems,
        liveItems: candidate.liveItems,
        dueUnconsumedItems: candidate.dueUnconsumedItems,
        existingSaleMovements: candidate.saleMovements,
        // Ja ha linha no razao para este pedido E ainda ha item a concluir ou
        // a baixar: as linhas que faltam entram, as que existem nao repetem.
        partialLedger:
          candidate.saleMovements > 0 &&
          candidate.readyItems + candidate.dueUnconsumedItems > 0,
      },
      orderStatusFrom: candidate.orderStatus,
      plan: 'SKIP_NOTHING_TO_DO',
      effect: null,
      applied: false,
    };
    const skip = skipReason(candidate);
    if (skip) return { ...base, plan: skip };

    if (options.mode === 'dry-run') {
      const outcome = await this.simulate(tenantId, branchId, candidate);
      return { ...base, plan: planOf(outcome), effect: effectOf(outcome) };
    }

    const result = await this.prisma.$transaction(
      async (tx): Promise<ApplyResult> => {
        const locked = await this.lockAndReread(
          tx,
          tenantId,
          branchId,
          candidate,
        );
        // RELIDO SOB A TRAVA: o pedido pode ter sido cancelado entre a
        // varredura e agora.
        const recheck = skipReason({ ...candidate, ...locked });
        if (recheck) return { kind: 'SKIPPED', plan: recheck };
        const outcome = await this.physical.applyEffectsWithin(tx, {
          tenantId,
          branchId,
          deliveryId: candidate.deliveryId,
          actor: systemDomainActor(tenantId, branchId, REPAIR_ACTOR_NAME),
          source: 'LEGACY_REPAIR',
        });
        return { kind: 'APPLIED', outcome };
      },
    );
    if (result.kind === 'SKIPPED') return { ...base, plan: result.plan };
    const { outcome } = result;
    await this.physical.recordStockAudit(outcome);
    this.physical.announce(outcome);
    return {
      ...base,
      plan: planOf(outcome),
      effect: effectOf(outcome),
      applied:
        DeliveryPhysicalCompletion.changed(outcome) || outcome.pending !== null,
    };
  }

  /**
   * O "FARIA" LITERAL DO DRY-RUN: o nucleo roda sobre as mesmas travas e a
   * transacao e desfeita no fim pela sentinela. Com a transacao registrada como
   * AMBIENTE, qualquer aviso adiado (socket, escoamento do canal) cai numa
   * lista que ninguem executa.
   */
  private async simulate(
    tenantId: string,
    branchId: string,
    candidate: CandidateRow,
  ): Promise<PhysicalEffectsOutcome> {
    try {
      await this.prisma.$transaction(async (tx) => {
        const operation = async () => {
          await this.lockAndReread(tx, tenantId, branchId, candidate);
          const outcome = await this.physical.applyEffectsWithin(tx, {
            tenantId,
            branchId,
            deliveryId: candidate.deliveryId,
            actor: systemDomainActor(tenantId, branchId, REPAIR_ACTOR_NAME),
            source: 'LEGACY_REPAIR',
          });
          throw new DryRunRollback(outcome);
        };
        const discarded: Array<() => void | Promise<void>> = [];
        await (typeof this.prisma.runWithTransaction === 'function'
          ? this.prisma.runWithTransaction(tx, operation, discarded)
          : operation());
      });
    } catch (error) {
      if (error instanceof DryRunRollback) return error.outcome;
      throw error;
    }
    throw new Error('DRY_RUN_SIMULATION_DID_NOT_ROLL_BACK');
  }

  private async lockAndReread(
    tx: Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
    candidate: CandidateRow,
  ): Promise<Pick<CandidateRow, 'orderStatus'>> {
    const bill = await tx.bill.findFirst({
      where: { tenantId, branchId, orderId: candidate.orderId },
      select: { id: true },
    });
    if (bill && !(await lockBillForUpdate(tx, tenantId, branchId, bill.id))) {
      throw new NotFoundException('Conta não encontrada');
    }
    if (
      !(await lockDeliveryForUpdate(
        tx,
        tenantId,
        branchId,
        candidate.deliveryId,
      ))
    ) {
      throw new NotFoundException('Entrega não encontrada');
    }
    const order = await tx.order.findFirst({
      where: { id: candidate.orderId, tenantId, branchId },
      select: { status: true },
    });
    return { orderStatus: order?.status ?? 'CANCELLED' };
  }

  /**
   * Os candidatos: toda entrega `DELIVERED` com pedido, ate a hora pedida, em
   * que ALGO ficou para tras — sem filtrar autoridade, evidencia nem
   * cancelamento, para o relatorio poder dizer por que cada uma ficou de fora.
   * Sem `OR` no texto (o guard de tenant recusaria o SQL cru sob TenantScope).
   */
  private async findCandidates(
    tenantId: string,
    branchId: string,
    deliveredBefore: Date,
    limit: number,
  ): Promise<CandidateRow[]> {
    const rows = await this.prisma.$queryRaw<CandidateRow[]>(Prisma.sql`
      SELECT candidate.*
      FROM (
        SELECT
          d."id" AS "deliveryId",
          d."code" AS "code",
          d."orderId" AS "orderId",
          d."deliveredAt" AS "deliveredAt",
          d."courierReportedDeliveredAt" AS "courierReportedDeliveredAt",
          d."settledAt" AS "settledAt",
          o."origin"::text AS "origin",
          o."channel"::text AS "channel",
          o."status"::text AS "orderStatus",
          (
            SELECT count(*)::int FROM "KitchenTicket" kt
            WHERE kt."tenantId" = ${tenantId}
              AND kt."branchId" = ${branchId}
              AND kt."orderId" = o."id"
              AND kt."status" = 'READY'
          ) AS "readyTickets",
          (
            SELECT count(*)::int FROM "OrderItem" oi
            WHERE oi."tenantId" = ${tenantId}
              AND oi."branchId" = ${branchId}
              AND oi."orderId" = o."id"
              AND oi."status" = 'READY'
          ) AS "readyItems",
          (
            SELECT count(*)::int FROM "OrderItem" oi
            WHERE oi."tenantId" = ${tenantId}
              AND oi."branchId" = ${branchId}
              AND oi."orderId" = o."id"
              AND oi."status" NOT IN ('READY', 'DELIVERED', 'CANCELLED')
          ) AS "liveItems",
          (
            SELECT count(*)::int FROM "OrderItem" oi
            WHERE oi."tenantId" = ${tenantId}
              AND oi."branchId" = ${branchId}
              AND oi."orderId" = o."id"
              AND oi."status" = 'DELIVERED'
              AND oi."stockConsumedAt" IS NULL
              AND COALESCE(oi."stockTimingSnapshot", bs."stockConsumptionTiming", 'ON_ITEM_DELIVERED') = 'ON_ITEM_DELIVERED'
          ) AS "dueUnconsumedItems",
          (
            SELECT count(*)::int FROM "StockMovement" sm
            JOIN "OrderItem" oi
              ON oi."id" = sm."referenceId"
             AND oi."tenantId" = ${tenantId}
             AND oi."branchId" = ${branchId}
             AND oi."orderId" = o."id"
            WHERE sm."tenantId" = ${tenantId}
              AND sm."branchId" = ${branchId}
              AND sm."type" = 'SALE_CONSUMPTION'
              AND sm."referenceType" = 'ORDER_ITEM'
          ) AS "saleMovements",
          CASE
            WHEN o."status" NOT IN ('DELIVERED', 'CANCELLED')
             AND NOT EXISTS (
               SELECT 1 FROM "OrderItem" oi
               WHERE oi."tenantId" = ${tenantId}
                 AND oi."branchId" = ${branchId}
                 AND oi."orderId" = o."id"
                 AND oi."status" NOT IN ('DELIVERED', 'CANCELLED')
             )
            THEN 1
            ELSE 0
          END AS "orderConcludable"
        FROM "DeliveryOrder" d
        JOIN "Order" o
          ON o."id" = d."orderId"
         AND o."tenantId" = ${tenantId}
         AND o."branchId" = ${branchId}
        LEFT JOIN "BranchSettings" bs
          ON bs."tenantId" = ${tenantId}
         AND bs."branchId" = ${branchId}
        WHERE d."tenantId" = ${tenantId}
          AND d."branchId" = ${branchId}
          AND d."status" = 'DELIVERED'
          AND COALESCE(d."deliveredAt", ${deliveredBefore}) <= ${deliveredBefore}
      ) AS candidate
      WHERE candidate."readyTickets"
          + candidate."readyItems"
          + candidate."dueUnconsumedItems"
          + candidate."orderConcludable" > 0
      ORDER BY candidate."deliveredAt" ASC NULLS FIRST, candidate."deliveryId" ASC
      LIMIT ${limit}
    `);
    return rows.map((row) => ({
      ...row,
      readyTickets: Number(row.readyTickets),
      readyItems: Number(row.readyItems),
      liveItems: Number(row.liveItems),
      dueUnconsumedItems: Number(row.dueUnconsumedItems),
      saleMovements: Number(row.saleMovements),
    }));
  }
}

function evidenceOf(
  row: Pick<CandidateRow, 'courierReportedDeliveredAt' | 'settledAt'>,
): RepairReportRow['evidence'] {
  if (row.courierReportedDeliveredAt) return 'COURIER_REPORT';
  if (row.settledAt) return 'SETTLEMENT';
  return null;
}

function skipReason(row: CandidateRow): RepairPlan | null {
  if (!row.deliveredAt) return 'SKIP_NO_PHYSICAL_TIME';
  if (!evidenceOf(row)) return 'SKIP_NO_EVIDENCE';
  if (row.orderStatus === 'CANCELLED') return 'SKIP_ORDER_CANCELLED';
  const verdict = passReleaseVerdict({
    origin: row.origin as Parameters<typeof passReleaseVerdict>[0]['origin'],
    channel: row.channel as Parameters<typeof passReleaseVerdict>[0]['channel'],
    delivery: { status: 'DELIVERED' },
  });
  if (verdict !== 'ROUTE_OWNS_CONCLUSION') return 'SKIP_OUT_OF_AUTHORITY';
  if (row.liveItems > 0) return 'SKIP_BLOCKED_LIVE_PRODUCTION';
  return null;
}

function planOf(outcome: PhysicalEffectsOutcome): RepairPlan {
  if (outcome.pending?.reason === 'STOCK_FLOOR') return 'PENDING_STOCK_FLOOR';
  if (outcome.pending?.reason === 'INGREDIENT_UNAVAILABLE') {
    return 'PENDING_INGREDIENT_UNAVAILABLE';
  }
  if (outcome.skipped === 'OUT_OF_AUTHORITY') return 'SKIP_OUT_OF_AUTHORITY';
  if (outcome.skipped === 'ORDER_CANCELLED') return 'SKIP_ORDER_CANCELLED';
  return DeliveryPhysicalCompletion.changed(outcome)
    ? 'APPLY'
    : 'SKIP_NOTHING_TO_DO';
}

function effectOf(outcome: PhysicalEffectsOutcome): RepairReportRow['effect'] {
  return {
    concludedTickets: outcome.concludedTickets.length,
    concludedItems: outcome.concludedItemIds.length,
    orderStatusTo: outcome.orderStatusChange?.to ?? outcome.orderStatus,
    consumedItems: outcome.consumedItemIds.length,
    pendingReason: outcome.pending?.reason ?? null,
  };
}
