import { Prisma } from '@prisma/client';
import type { PrismaService } from '../database/prisma.service';

/**
 * O INVENTARIO DO LEGADO DA CORRIDA (Entregas V3, subpasso 5.0) — SO LEITURA.
 *
 * Desde 26/09/2026 toda saida nasce com uma `DeliveryRun`. As paradas de
 * antes nao tem `runId`, e o painel ainda as agrupa pelo par entregador +
 * saida (`legacy:<courierId>@<iso>`, os adaptadores S1–S4 do projeto do
 * incremento 5). O adaptador so pode sair quando nao houver mais legado
 * ABERTO — e "achar que acabou" nao e numero. Este inventario e o numero, por
 * tenant e por filial, sem dado pessoal:
 *
 *   - ABERTO: `runId` nulo, com entregador e saida, e ainda na rua ou com
 *     algo pendente — DISPATCHED, ou DELIVERED sem retorno ou sem acerto. E o
 *     que ainda depende do adaptador. Paradas, grupos distintos e a saida mais
 *     antiga.
 *   - AMBIGUO: grupos do mesmo par (entregador, saida) que misturam linha sem
 *     `runId` e linha com `runId`. O recolhimento recusa fundir
 *     (`DELIVERY_RUN_SPLIT`); a materializacao (5.8) tambem vai recusar.
 *   - FECHADO (historico): o legado que ja terminou — entregue, retornado e
 *     acertado, ou cancelado. So leitura; nunca precisa do adaptador.
 *
 * UMA CONSULTA POR FILIAL, AGREGADA NO BANCO. SQL sem `OR` de proposito: o
 * guard de tenant recusa `OR`/`UNION` em SQL cru sob escopo de tenant (ver o
 * seletor da conclusao fisica); "aberta" vira uma soma de indicadores com
 * `CASE`. Nada e escrito: nem transacao de simulacao, nem sequencia gasta.
 *
 * A MATERIALIZACAO (`--apply`, subpasso 5.8) NAO MORA AQUI: e
 * `legacy-runs-materialize.ts`, com o plano no dry-run e autorizacao para
 * producao.
 */

export type LegacyRunsBranchReport = {
  branchId: string;
  openLegacy: {
    stops: number;
    groups: number;
    oldestDispatchedAt: string | null;
  };
  ambiguous: {
    groups: number;
    /** Dos ambiguos, os que ainda tem parada legada aberta. */
    openGroups: number;
  };
  closedHistorical: { stops: number; groups: number };
};

export type LegacyRunsReport = {
  mode: 'dry-run';
  tenantId: string;
  processedAt: string;
  branches: LegacyRunsBranchReport[];
  totals: {
    openLegacyStops: number;
    openLegacyGroups: number;
    oldestOpenDispatchedAt: string | null;
    ambiguousGroups: number;
    ambiguousOpenGroups: number;
    closedHistoricalStops: number;
    closedHistoricalGroups: number;
  };
  /**
   * Zero legado aberto neste tenant AGORA. A regra de retirada do adaptador
   * pede zero em TODOS os tenants por sete dias seguidos — um relatorio so
   * nao aposenta nada.
   */
  openLegacyIsZero: boolean;
};

type BranchAggregate = {
  openStops: number;
  openGroups: number;
  oldestOpenDispatchedAt: Date | null;
  ambiguousGroups: number;
  ambiguousOpenGroups: number;
  closedStops: number;
  closedGroups: number;
};

export class DeliveryLegacyRunsInventory {
  constructor(private readonly prisma: PrismaService) {}

  async run(options: {
    tenantId: string;
    now?: Date;
  }): Promise<LegacyRunsReport> {
    const { tenantId } = options;
    const branches = await this.prisma.branch.findMany({
      where: { tenantId },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    const reports: LegacyRunsBranchReport[] = [];
    for (const branch of branches) {
      reports.push(await this.branchReport(tenantId, branch.id));
    }
    const sum = (pick: (row: LegacyRunsBranchReport) => number) =>
      reports.reduce((total, row) => total + pick(row), 0);
    const oldest = reports
      .map((row) => row.openLegacy.oldestDispatchedAt)
      .filter((value): value is string => value !== null)
      .sort()[0];
    const openLegacyStops = sum((row) => row.openLegacy.stops);
    return {
      mode: 'dry-run',
      tenantId,
      processedAt: (options.now ?? new Date()).toISOString(),
      branches: reports,
      totals: {
        openLegacyStops,
        openLegacyGroups: sum((row) => row.openLegacy.groups),
        oldestOpenDispatchedAt: oldest ?? null,
        ambiguousGroups: sum((row) => row.ambiguous.groups),
        ambiguousOpenGroups: sum((row) => row.ambiguous.openGroups),
        closedHistoricalStops: sum((row) => row.closedHistorical.stops),
        closedHistoricalGroups: sum((row) => row.closedHistorical.groups),
      },
      openLegacyIsZero: openLegacyStops === 0,
    };
  }

  private async branchReport(
    tenantId: string,
    branchId: string,
  ): Promise<LegacyRunsBranchReport> {
    const [row] = await this.prisma.$queryRaw<BranchAggregate[]>(Prisma.sql`
      WITH pairs AS (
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
          )::int AS "openLegacyStops"
        FROM "DeliveryOrder" d
        WHERE d."tenantId" = ${tenantId}
          AND d."branchId" = ${branchId}
          AND d."courierId" IS NOT NULL
          AND d."dispatchedAt" IS NOT NULL
        GROUP BY d."courierId", d."dispatchedAt"
      )
      SELECT
        COALESCE(SUM(p."openLegacyStops"), 0)::int AS "openStops",
        (COUNT(*) FILTER (WHERE p."openLegacyStops" > 0))::int AS "openGroups",
        MIN(p."dispatchedAt") FILTER (WHERE p."openLegacyStops" > 0) AS "oldestOpenDispatchedAt",
        (COUNT(*) FILTER (WHERE p."legacyStops" > 0 AND p."persistedStops" > 0))::int AS "ambiguousGroups",
        (COUNT(*) FILTER (
          WHERE p."legacyStops" > 0 AND p."persistedStops" > 0 AND p."openLegacyStops" > 0
        ))::int AS "ambiguousOpenGroups",
        COALESCE(SUM(p."legacyStops" - p."openLegacyStops"), 0)::int AS "closedStops",
        (COUNT(*) FILTER (WHERE p."legacyStops" > 0 AND p."openLegacyStops" = 0))::int AS "closedGroups"
      FROM pairs p
    `);
    return {
      branchId,
      openLegacy: {
        stops: row?.openStops ?? 0,
        groups: row?.openGroups ?? 0,
        oldestDispatchedAt: row?.oldestOpenDispatchedAt?.toISOString() ?? null,
      },
      ambiguous: {
        groups: row?.ambiguousGroups ?? 0,
        openGroups: row?.ambiguousOpenGroups ?? 0,
      },
      closedHistorical: {
        stops: row?.closedStops ?? 0,
        groups: row?.closedGroups ?? 0,
      },
    };
  }
}
