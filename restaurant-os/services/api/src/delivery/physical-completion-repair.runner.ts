import { NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { systemDomainActor } from '../auth/domain-actor';
import type { PrismaService } from '../database/prisma.service';
import {
  lockBillForUpdate,
  lockDeliveryForUpdate,
} from '../database/transaction-locks';
import { passReleaseVerdict } from '../kitchen/pass-release-policy';
import { safeErrorDescriptor } from '../observability/safe-log';
import { DELIVERY_PHYSICAL_EFFECT_PENDING } from '../operational-alerts/alert.constants';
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
 *
 * O TETO (`--max`) VAI PARA O QUE PODE SER CONSERTADO (27/09/2026). A
 * varredura trazia as mais velhas primeiro e cortava no teto; as mais velhas
 * de um legado sao justamente as que nunca serao reparadas (sem evidencia,
 * iFood, cancelada, producao viva), e com `--max` delas o `--apply` repetido
 * nunca chegava numa reparavel — e a primeira filial gastava o teto sozinha.
 * Agora cada candidata tem um NIVEL, calculado no SQL com o mesmo predicado de
 * `skipReason`: 0 = elegivel e nunca tentada (sem alerta de pendencia aberto),
 * 1 = elegivel mas ja sabidamente presa na regra de estoque (alerta aberto;
 * so volta a ser tentada depois das novas), 2 = fora do reparo (so explicada
 * no relatorio). O teto e preenchido nivel a nivel e, dentro de cada nivel, em
 * rodizio entre as filiais.
 *
 * UMA LINHA QUE FALHA NAO DERRUBA A EXECUCAO, E NAO SOME. Cada entrega tem a
 * propria transacao (com prazo explicito, ver `REPAIR_TRANSACTION_OPTIONS`) e
 * o proprio `try/catch`: a falha vira a linha `FAILED_<codigo>` no relatorio,
 * com tipo, codigo e impressao digital do erro (nunca a mensagem, que pode
 * carregar dado), o relatorio sai inteiro e `failed` > 0 faz o CLI terminar
 * com codigo 1. Nada e engolido: a linha diz que falhou e se chegou a ser
 * aplicada.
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
  | 'SKIP_BLOCKED_LIVE_PRODUCTION'
  | `FAILED_${string}`;

/** Por que uma linha falhou — sem a mensagem do erro, que pode ter dado. */
export type RepairFailure = {
  /**
   * `TRANSACTION`: a transacao da linha (ou a simulacao do dry-run) falhou e
   * foi desfeita inteira — nada aplicado. `AFTER_COMMIT`: a transacao
   * COMMITOU (`applied` diz se houve efeito) e o que vem depois do commit — a
   * trilha de estoque, os avisos — falhou.
   */
  stage: 'TRANSACTION' | 'AFTER_COMMIT';
  errorType: string;
  errorCode: string | null;
  errorFingerprint: string;
};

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
  /** `null` quando a linha nao falhou. */
  failure: RepairFailure | null;
};

export type RepairReport = {
  mode: 'dry-run' | 'apply';
  tenantId: string;
  deliveredBefore: string;
  processedAt: string;
  branches: number;
  candidates: number;
  applied: number;
  /** Linhas `FAILED_*`. Maior que zero faz o CLI sair com codigo 1. */
  failed: number;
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
  /** 0 = elegivel e nova, 1 = elegivel e sabidamente presa, 2 = fora. */
  rank: number;
};

type ApplyResult =
  | { kind: 'SKIPPED'; plan: RepairPlan }
  | { kind: 'APPLIED'; outcome: PhysicalEffectsOutcome };

type SelectedCandidate = { branchId: string; candidate: CandidateRow };

export const REPAIR_ACTOR_NAME = 'delivery-physical-repair';
const MAX_REPAIR_ROWS = 2_000;
/** Os niveis de `findCandidates`, na ordem em que o teto os consome. */
const RANKS = [0, 1, 2] as const;

/**
 * O PRAZO DE CADA LINHA — um ajuste de CORRETUDE de um job em lote, e nao de
 * paciencia de teste.
 *
 * A transacao de uma entrega trava conta -> entrega -> insumos em linhas que a
 * operacao VIVA tambem trava: o "Entreguei", a baixa, o Recolher e o pagamento
 * rodam pelo kernel critico, cujo teto de transacao e 30 s
 * (`DEFAULT_KERNEL_TRANSACTION_TIMEOUT_MS` em `idempotency.service.ts`). Com o
 * padrao do Prisma (5 s), a linha do reparo morria justamente quando a filial
 * estava ocupada — esperando uma trava que a operacao solta, no pior caso,
 * depois de 30 s. 60 s = o teto de quem pode estar segurando a trava + a mesma
 * folga para o trabalho proprio da linha (plano, conclusao, baixa e journal de
 * UM pedido, que em si leva milissegundos). `maxWait` de 10 s: o reparo roda
 * sozinho no proprio pool, uma linha por vez, e so espera conexao quando o
 * banco esta saturado — ai e melhor a linha falhar com nome (`FAILED_P2024`)
 * do que ficar pendurada.
 */
export const REPAIR_TRANSACTION_OPTIONS = {
  maxWait: 10_000,
  timeout: 60_000,
} as const;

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
    // Cada filial traz as SUAS `max` melhores (ja ordenadas por nivel): e o
    // bastante para qualquer divisao justa do teto entre elas.
    const perBranch: Array<{ branchId: string; candidates: CandidateRow[] }> =
      [];
    for (const branch of branches) {
      perBranch.push({
        branchId: branch.id,
        candidates: await this.findCandidates(
          options.tenantId,
          branch.id,
          options.deliveredBefore,
          max,
        ),
      });
    }
    const rows: RepairReportRow[] = [];
    for (const { branchId, candidate } of fairSelection(perBranch, max)) {
      rows.push(
        await this.handleSafely(options, options.tenantId, branchId, candidate),
      );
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
      failed: rows.filter((row) => row.failure !== null).length,
      totals,
      rows,
    };
  }

  /**
   * A LINHA COM REDE: qualquer falha da transacao dela vira `FAILED_<codigo>`
   * e a execucao segue para a proxima. A transacao que falhou ja foi desfeita
   * pelo Prisma — nada daquela entrega ficou gravado —, entao `applied` e
   * falso e o relatorio diz exatamente isso.
   */
  private async handleSafely(
    options: RepairOptions,
    tenantId: string,
    branchId: string,
    candidate: CandidateRow,
  ): Promise<RepairReportRow> {
    const base = baseRow(branchId, candidate);
    try {
      return await this.handle(options, tenantId, branchId, candidate, base);
    } catch (error) {
      return failedRow(base, 'TRANSACTION', error);
    }
  }

  private async handle(
    options: RepairOptions,
    tenantId: string,
    branchId: string,
    candidate: CandidateRow,
    base: RepairReportRow,
  ): Promise<RepairReportRow> {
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
      REPAIR_TRANSACTION_OPTIONS,
    );
    if (result.kind === 'SKIPPED') return { ...base, plan: result.plan };
    const { outcome } = result;
    const applied: RepairReportRow = {
      ...base,
      plan: planOf(outcome),
      effect: effectOf(outcome),
      applied:
        DeliveryPhysicalCompletion.changed(outcome) || outcome.pending !== null,
    };
    // Daqui para baixo a transacao JA COMMITOU: uma falha na trilha de estoque
    // (ou nos avisos) nao desfaz o efeito, e a linha diz as duas coisas —
    // aplicada, e falhou.
    try {
      await this.physical.recordStockAudit(outcome);
      this.physical.announce(outcome);
    } catch (error) {
      return failedRow(applied, 'AFTER_COMMIT', error);
    }
    return applied;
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
      }, REPAIR_TRANSACTION_OPTIONS);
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
   *
   * O NIVEL (`rank`) repete, no SQL, o predicado de `skipReason` — o mesmo que
   * `physical-completion-selector.ts` ja usa (a autoridade da corrida para uma
   * entrega DELIVERED e exatamente loja publica + entrega): 0 elegivel e nova,
   * 1 elegivel com alerta de pendencia ABERTO (presa na regra de estoque ate
   * entrar saldo), 2 fora do reparo. `skipReason` continua sendo a autoridade
   * da decisao; o nivel so decide QUEM entra no teto primeiro.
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
          END AS "orderConcludable",
          CASE
            WHEN d."deliveredAt" IS NOT NULL
             AND COALESCE(d."courierReportedDeliveredAt", d."settledAt") IS NOT NULL
             AND o."status" <> 'CANCELLED'
             AND o."origin" = 'PUBLIC_LINK'
             AND o."channel" = 'DELIVERY'
             AND NOT EXISTS (
               SELECT 1 FROM "OrderItem" oi
               WHERE oi."tenantId" = ${tenantId}
                 AND oi."branchId" = ${branchId}
                 AND oi."orderId" = o."id"
                 AND oi."status" NOT IN ('READY', 'DELIVERED', 'CANCELLED')
             )
            THEN (
              CASE
                WHEN EXISTS (
                  SELECT 1 FROM "OperationalAlert" a
                  WHERE a."tenantId" = ${tenantId}
                    AND a."branchId" = ${branchId}
                    AND a."type" = ${DELIVERY_PHYSICAL_EFFECT_PENDING}
                    AND a."entity" = 'DeliveryOrder'
                    AND a."entityId" = d."id"
                    AND a."status" IN ('OPEN', 'ACKNOWLEDGED')
                )
                THEN 1
                ELSE 0
              END
            )
            ELSE 2
          END AS "rank"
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
      ORDER BY
        candidate."rank" ASC,
        candidate."deliveredAt" ASC NULLS FIRST,
        candidate."deliveryId" ASC
      LIMIT ${limit}
    `);
    return rows.map((row) => ({
      ...row,
      readyTickets: Number(row.readyTickets),
      readyItems: Number(row.readyItems),
      liveItems: Number(row.liveItems),
      dueUnconsumedItems: Number(row.dueUnconsumedItems),
      saleMovements: Number(row.saleMovements),
      rank: Number(row.rank),
    }));
  }
}

/**
 * O TETO, JUSTO: nivel a nivel (as elegiveis novas antes das sabidamente
 * presas, e as duas antes das que so entram no relatorio) e, dentro de cada
 * nivel, em rodizio entre as filiais — a primeira filial em ordem de id nao
 * gasta o teto sozinha.
 */
function fairSelection(
  perBranch: ReadonlyArray<{ branchId: string; candidates: CandidateRow[] }>,
  max: number,
): SelectedCandidate[] {
  const selected: SelectedCandidate[] = [];
  for (const rank of RANKS) {
    const queues = perBranch.map((branch) => ({
      branchId: branch.branchId,
      rows: branch.candidates.filter((candidate) => candidate.rank === rank),
    }));
    let progressed = true;
    while (selected.length < max && progressed) {
      progressed = false;
      for (const queue of queues) {
        if (selected.length >= max) break;
        const next = queue.rows.shift();
        if (!next) continue;
        selected.push({ branchId: queue.branchId, candidate: next });
        progressed = true;
      }
    }
  }
  return selected;
}

function baseRow(branchId: string, candidate: CandidateRow): RepairReportRow {
  return {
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
    failure: null,
  };
}

/**
 * A LINHA QUE FALHOU, com nome: `FAILED_<codigo>` — o codigo do Prisma/Postgres
 * quando ha (P2034 disputa, P2028 prazo da transacao, P2024 sem conexao), senao
 * o tipo do erro. Sem a mensagem: ela pode carregar valores de linha. A
 * impressao digital liga a linha ao log do mesmo erro.
 */
function failedRow(
  row: RepairReportRow,
  stage: RepairFailure['stage'],
  error: unknown,
): RepairReportRow {
  const descriptor = safeErrorDescriptor(error);
  const code = (descriptor.errorCode ?? descriptor.errorType)
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, '_');
  return {
    ...row,
    plan: `FAILED_${code}`,
    failure: {
      stage,
      errorType: descriptor.errorType,
      errorCode: descriptor.errorCode ?? null,
      errorFingerprint: descriptor.errorFingerprint,
    },
  };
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
