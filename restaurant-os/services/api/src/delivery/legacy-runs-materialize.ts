import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../database/prisma.service';
import { lockDeliveryForUpdate } from '../database/transaction-locks';

/**
 * A MATERIALIZACAO DO LEGADO DA CORRIDA (Entregas V3, subpasso 5.8).
 *
 * O legado ABERTO (as paradas de antes de 26/09/2026 sem `runId`, ainda na
 * rua ou com algo pendente) e o que prende o adaptador `legacy:<c>@<iso>` do
 * painel (S1–S4 do projeto do incremento 5). Materializar e dar a cada grupo
 * a identidade que ele sempre teve fisicamente: uma `DeliveryRun`.
 *
 * A REGRA E A DO RECOLHIMENTO (S4, `delivery-run.service.ts`), sem recolher:
 *  - o grupo e o par (entregador, saida); so entra o que tem parada legada
 *    ABERTA — o fechado nunca precisa do adaptador;
 *  - AMBIGUO (o mesmo par com parada ja ligada a uma corrida) nao e tocado:
 *    o recolhimento recusa fundir (`DELIVERY_RUN_SPLIT`) e aqui e igual;
 *  - a corrida nasce com `dispatchedBy` nulo (ninguem a despachou pelo
 *    caminho novo: o autor e desconhecido, e nulo e a verdade), sem fundo de
 *    troco e na revisao 1 do plano, SEM linha de revisao: o plano do legado
 *    e inferido da cadeia, como no replanejamento (5.5);
 *  - TODA parada do par ainda sem `runId` e carimbada, aberta ou fechada: a
 *    viagem fisica e uma so, e um par meio ligado viraria "ambiguo" no
 *    inventario.
 *
 * DRY-RUN E O PADRAO e e SO LEITURA: a mesma consulta agregada do inventario,
 * sem transacao e sem trava — nada disputa com a operacao ao vivo. O APPLY
 * trabalha grupo a grupo, cada um na sua transacao: trava as paradas por id
 * (a mesma ordem do recolhimento; nenhuma conta e travada, entao a hierarquia
 * conta -> entrega nao se inverte), rele o par sob a trava e so entao cria e
 * carimba. Um recolhimento que materializou o grupo no meio do caminho vira
 * `SKIPPED_ALREADY_LINKED`; um par que mudou, `SKIPPED_CHANGED`. Rodar de novo
 * e seguro: o que ja foi materializado nao e candidato.
 *
 * O relatorio nao carrega dado pessoal: ids de filial, entregador e corrida,
 * a saida e contagens.
 */

export type LegacyMaterializePlan =
  | 'MATERIALIZE'
  | 'SKIPPED_AMBIGUOUS'
  | 'SKIPPED_ALREADY_LINKED'
  | 'SKIPPED_CHANGED'
  | 'FAILED';

export type LegacyMaterializeRow = {
  branchId: string;
  courierId: string;
  dispatchedAt: string;
  /** Paradas legadas (sem `runId`) do par no momento da varredura. */
  legacyStops: number;
  /** Delas, as abertas — o que prende o adaptador. */
  openStops: number;
  plan: LegacyMaterializePlan;
  /** A corrida criada; so no apply que aplicou. */
  runId: string | null;
  /** Paradas carimbadas; so no apply que aplicou. */
  linkedStops: number;
  applied: boolean;
  failure: string | null;
};

export type LegacyMaterializeReport = {
  mode: 'dry-run' | 'apply';
  tenantId: string;
  processedAt: string;
  /** O teto de grupos desta execucao; o resto fica para a proxima. */
  max: number;
  candidates: number;
  totals: {
    materialize: number;
    skippedAmbiguous: number;
    skippedAlreadyLinked: number;
    skippedChanged: number;
    failed: number;
    linkedStops: number;
  };
  rows: LegacyMaterializeRow[];
};

export type LegacyMaterializeOptions = {
  tenantId: string;
  mode: 'dry-run' | 'apply';
  /** Exigido IGUAL ao tenant no apply: o tenant e nomeado duas vezes. */
  confirmTenant: string | null;
  max: number;
  now?: Date;
};

/** Grupos por execucao: o bastante para o legado real, pouco para travar. */
export const LEGACY_MATERIALIZE_MAX_GROUPS = 500;
export const LEGACY_MATERIALIZE_DEFAULT_GROUPS = 200;

const MATERIALIZE_TRANSACTION_OPTIONS = {
  maxWait: 5_000,
  timeout: 30_000,
} as const;

type CandidateRow = {
  courierId: string;
  dispatchedAt: Date;
  legacyStops: number;
  persistedStops: number;
  openStops: number;
};

type GroupOutcome =
  | { kind: 'APPLIED'; runId: string; linkedStops: number }
  | { kind: 'SKIPPED'; plan: 'SKIPPED_ALREADY_LINKED' | 'SKIPPED_CHANGED' };

export class DeliveryLegacyRunsMaterializer {
  constructor(private readonly prisma: PrismaService) {}

  async run(
    options: LegacyMaterializeOptions,
  ): Promise<LegacyMaterializeReport> {
    const { tenantId } = options;
    if (options.mode === 'apply' && options.confirmTenant !== tenantId) {
      throw new Error(
        'O modo apply exige --confirm-tenant igual ao tenant da materializacao.',
      );
    }
    const max = Math.max(
      1,
      Math.min(Math.trunc(options.max), LEGACY_MATERIALIZE_MAX_GROUPS),
    );
    const branches = await this.prisma.branch.findMany({
      where: { tenantId },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    const rows: LegacyMaterializeRow[] = [];
    for (const branch of branches) {
      if (rows.length >= max) break;
      const candidates = await this.findCandidates(
        tenantId,
        branch.id,
        max - rows.length,
      );
      for (const candidate of candidates) {
        const base = baseRow(branch.id, candidate);
        if (candidate.persistedStops > 0) {
          rows.push({ ...base, plan: 'SKIPPED_AMBIGUOUS' });
        } else if (options.mode === 'dry-run') {
          rows.push({ ...base, plan: 'MATERIALIZE' });
        } else {
          rows.push(
            await this.applySafely(tenantId, branch.id, candidate, base),
          );
        }
      }
    }
    const count = (plan: LegacyMaterializePlan) =>
      rows.filter((row) => row.plan === plan).length;
    return {
      mode: options.mode,
      tenantId,
      processedAt: (options.now ?? new Date()).toISOString(),
      max,
      candidates: rows.length,
      totals: {
        materialize: count('MATERIALIZE'),
        skippedAmbiguous: count('SKIPPED_AMBIGUOUS'),
        skippedAlreadyLinked: count('SKIPPED_ALREADY_LINKED'),
        skippedChanged: count('SKIPPED_CHANGED'),
        failed: count('FAILED'),
        linkedStops: rows.reduce((sum, row) => sum + row.linkedStops, 0),
      },
      rows,
    };
  }

  /**
   * Os pares com parada legada ABERTA, os mais antigos primeiro. A mesma
   * agregacao do inventario (SQL sem `OR`: o guard de tenant recusa `OR` em
   * SQL cru sob escopo de tenant), por par em vez de por filial.
   */
  private findCandidates(
    tenantId: string,
    branchId: string,
    limit: number,
  ): Promise<CandidateRow[]> {
    return this.prisma.$queryRaw<CandidateRow[]>(Prisma.sql`
      SELECT *
      FROM (
        SELECT
          d."courierId" AS "courierId",
          d."dispatchedAt" AS "dispatchedAt",
          SUM(CASE WHEN d."runId" IS NULL THEN 1 ELSE 0 END)::int AS "legacyStops",
          SUM(CASE WHEN d."runId" IS NULL THEN 0 ELSE 1 END)::int AS "persistedStops",
          SUM(
            CASE
              WHEN d."runId" IS NOT NULL THEN 0
              WHEN d."status" = 'DISPATCHED' THEN 1
              WHEN d."status" <> 'DELIVERED' THEN 0
              WHEN d."returnedAt" IS NULL THEN 1
              WHEN d."settledAt" IS NULL THEN 1
              ELSE 0
            END
          )::int AS "openStops"
        FROM "DeliveryOrder" d
        WHERE d."tenantId" = ${tenantId}
          AND d."branchId" = ${branchId}
          AND d."courierId" IS NOT NULL
          AND d."dispatchedAt" IS NOT NULL
        GROUP BY d."courierId", d."dispatchedAt"
      ) p
      WHERE p."openStops" > 0
      ORDER BY p."dispatchedAt" ASC, p."courierId" ASC
      LIMIT ${limit}
    `);
  }

  /**
   * O GRUPO COM REDE: a falha da transacao dele vira `FAILED` e a execucao
   * segue. A transacao que falhou ja foi desfeita — nada daquele grupo ficou
   * gravado.
   */
  private async applySafely(
    tenantId: string,
    branchId: string,
    candidate: CandidateRow,
    base: LegacyMaterializeRow,
  ): Promise<LegacyMaterializeRow> {
    try {
      const outcome = await this.prisma.$transaction(
        (tx) => this.materializeWithin(tx, tenantId, branchId, candidate),
        MATERIALIZE_TRANSACTION_OPTIONS,
      );
      if (outcome.kind === 'SKIPPED') return { ...base, plan: outcome.plan };
      return {
        ...base,
        plan: 'MATERIALIZE',
        runId: outcome.runId,
        linkedStops: outcome.linkedStops,
        applied: true,
      };
    } catch (error) {
      // So o codigo (P2034, LEGACY_MATERIALIZE_...) ou o nome do erro: a
      // mensagem pode carregar valores de linha, e o relatorio nao carrega.
      const code = (error as { code?: unknown } | null)?.code;
      return {
        ...base,
        plan: 'FAILED',
        failure:
          typeof code === 'string'
            ? code
            : error instanceof Error
              ? error.message.startsWith('LEGACY_MATERIALIZE_')
                ? error.message
                : error.name
              : 'UnknownError',
      };
    }
  }

  private async materializeWithin(
    tx: Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
    candidate: CandidateRow,
  ): Promise<GroupOutcome> {
    // O par (entregador, saida), com tenant e filial LITERAIS em cada
    // consulta (`check-tenant-query-scoping.mjs`).
    const { courierId, dispatchedAt } = candidate;
    const scanned = await tx.deliveryOrder.findMany({
      where: { tenantId, branchId, courierId, dispatchedAt },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    for (const { id } of scanned) {
      await lockDeliveryForUpdate(tx, tenantId, branchId, id);
    }
    // RELIDO SOB A TRAVA: um recolhimento pode ter materializado o grupo, ou
    // uma parada pode ter entrado ou saido do par, entre a varredura e agora.
    const locked = await tx.deliveryOrder.findMany({
      where: { tenantId, branchId, courierId, dispatchedAt },
      select: { id: true, runId: true },
      orderBy: { id: 'asc' },
    });
    const sameSet =
      locked.length === scanned.length &&
      locked.every((row, index) => row.id === scanned[index].id);
    if (!sameSet) return { kind: 'SKIPPED', plan: 'SKIPPED_CHANGED' };
    const legacy = locked.filter((row) => row.runId === null);
    if (legacy.length === 0) {
      return { kind: 'SKIPPED', plan: 'SKIPPED_ALREADY_LINKED' };
    }
    if (legacy.length !== locked.length) {
      return { kind: 'SKIPPED', plan: 'SKIPPED_CHANGED' };
    }

    const runId = randomUUID();
    await tx.deliveryRun.create({
      data: {
        id: runId,
        tenantId,
        branchId,
        courierId: candidate.courierId,
        dispatchedAt: candidate.dispatchedAt,
        dispatchedBy: null,
        changeFundCents: null,
        planRevision: 1,
      },
    });
    const stamped = await tx.deliveryOrder.updateMany({
      where: {
        tenantId,
        branchId,
        id: { in: legacy.map((row) => row.id) },
        runId: null,
      },
      data: { runId },
    });
    if (stamped.count !== legacy.length) {
      // Sob a trava isto nao acontece; se acontecer, nada fica gravado.
      throw new Error('LEGACY_MATERIALIZE_STAMP_MISMATCH');
    }
    return { kind: 'APPLIED', runId, linkedStops: stamped.count };
  }
}

function baseRow(
  branchId: string,
  candidate: CandidateRow,
): LegacyMaterializeRow {
  return {
    branchId,
    courierId: candidate.courierId,
    dispatchedAt: candidate.dispatchedAt.toISOString(),
    legacyStops: candidate.legacyStops,
    openStops: candidate.openStops,
    plan: 'MATERIALIZE',
    runId: null,
    linkedStops: 0,
    applied: false,
    failure: null,
  };
}
