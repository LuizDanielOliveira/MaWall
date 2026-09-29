import { Prisma } from '@prisma/client';
import type { PrismaService } from '../database/prisma.service';

/**
 * O CENSO ANTES DO ROLLBACK DE CODIGO DA V3 (Entregas V3, incremento 9,
 * V3-MIG04) — SO LEITURA.
 *
 * As migracoes da V3 sao aditivas e FICAM no rollback: volta o codigo, o
 * schema continua o N. O ensaio `scripts/drill-delivery-v3-code-rollback.mjs`
 * prova que o codigo anterior a V3 le, entrega e recolhe sobre esse schema,
 * com fatos da V3 gravados, sem dobrar estoque nem dinheiro. O que ele NAO
 * pode provar e que o codigo antigo entende um estado que so a V3 tem — e ha
 * estados assim. Este censo os conta, por filial, e o rollback so segue com
 * TODOS em zero (`verdict: GO`). Enquanto nao for zero, a V3 continua no ar e
 * o operador drena: termina a volta da comida, resolve a ocorrencia, recolhe
 * a corrida.
 *
 * OS BLOQUEIOS, e o que daria errado com o codigo antigo:
 *
 *   - `returningGoods`: parada DISPATCHED com a tentativa encerrada pela loja
 *     (`attemptEndedAt`) — a comida esta voltando. O N-1 a ve "na rua" e deixa
 *     o motoboy tocar "Entreguei" numa entrega que nao vai acontecer.
 *   - `redispatchedOpen`: parada da tentativa 2 em diante ainda aberta (na rua,
 *     ou entregue sem retorno). O N-1 nao distingue tentativa: o portal antigo
 *     manda a chave deterministica da parada (`courier.arrived.<id>`); se a
 *     tentativa anterior usou a mesma chave, o kernel do N-1 devolve aquele
 *     recibo e o "Cheguei"/"Entreguei" desta se perde calado (o defeito que o
 *     V3-MIG01 fechou na V3 e que o N-1 nao tem).
 *   - `awaitingRedispatch`: parada que ja saiu pela V3 e voltou para a fila
 *     (PENDING/ASSIGNED com tentativa >= 1). O despacho do N-1 nao soma
 *     tentativa: no roll-forward a V3 leria a declaracao e a ocorrencia da
 *     saida anterior como se fossem desta.
 *   - `activeIncidents`: ocorrencia aberta, em analise ou encaminhada. O N-1 nao
 *     tem a tela; o motoboy e a loja perderiam o fio.
 *   - `goodsWithCourier`: mercadoria sob custodia do entregador (cancelada na
 *     rua, devolucao pendente). O Recolher do N-1 nao recebe mercadoria.
 *   - `unreadableDoorDeclarations`: parada sem acerto cuja declaracao da porta
 *     na tentativa atual o N-1 nao le — varias formas, parcial, nao recebido,
 *     forma desconhecida ou revisada. A V3 so projeta nas colunas antigas a
 *     declaracao de UMA forma, RECEBIDA, na revisao 1; o Recolher do N-1 le
 *     so as colunas e acertaria o dinheiro errado.
 *
 * O QUE NAO BLOQUEIA, e vai no relatorio como informacao:
 *
 *   - `openRuns`: corridas sem fechamento. O N-1 as le e recolhe (o ensaio).
 *   - `deliveredAwaitingSettlement`: entregues sem acerto. O Recolher do N-1
 *     baixa o estoque so do item ainda sem baixa (`stockConsumedAt` nulo) e
 *     conclui so o que estava PRONTO: a conclusao fisica da V3 nao se repete.
 *   - `receiptCorrections`: correcoes de contagem no recibo. O N-1 mostra o
 *     recibo v1 (a contagem original); a correcao fica na tabela append-only e
 *     volta a valer no roll-forward.
 *
 * O ESCOPO E O DO TENANT, como no inventario do legado: uma consulta agregada
 * por tabela e por filial, com `tenantId` e `branchId` literais, SQL sem `OR`
 * (o guard de tenant recusa `OR`/`UNION` em SQL cru sob escopo de tenant).
 * Nada e escrito. Sem dado pessoal: so ids de filial e contagens.
 */

export const ROLLBACK_BLOCKERS = [
  'returningGoods',
  'redispatchedOpen',
  'awaitingRedispatch',
  'activeIncidents',
  'goodsWithCourier',
  'unreadableDoorDeclarations',
] as const;

export type RollbackBlocker = (typeof ROLLBACK_BLOCKERS)[number];

export type RollbackCensusBranch = {
  branchId: string;
  blockers: Record<RollbackBlocker, number>;
  info: {
    openRuns: number;
    deliveredAwaitingSettlement: number;
    receiptCorrections: number;
  };
};

export type RollbackCensusReport = {
  mode: 'read-only';
  tenantId: string;
  processedAt: string;
  branches: RollbackCensusBranch[];
  totals: RollbackCensusBranch['blockers'] & RollbackCensusBranch['info'];
  /** Os bloqueios com contagem acima de zero, na ordem de `ROLLBACK_BLOCKERS`. */
  blocking: RollbackBlocker[];
  /** GO so com todo bloqueio em zero, em toda filial do tenant. */
  verdict: 'GO' | 'NO_GO';
};

type StopAggregate = {
  returningGoods: number;
  redispatchedOpen: number;
  awaitingRedispatch: number;
  deliveredAwaitingSettlement: number;
};

type IncidentAggregate = { activeIncidents: number; goodsWithCourier: number };

export class DeliveryV3RollbackCensus {
  constructor(private readonly prisma: PrismaService) {}

  async run(options: {
    tenantId: string;
    now?: Date;
  }): Promise<RollbackCensusReport> {
    const { tenantId } = options;
    const branches = await this.prisma.branch.findMany({
      where: { tenantId },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    const rows: RollbackCensusBranch[] = [];
    for (const branch of branches) {
      rows.push(await this.branchCensus(tenantId, branch.id));
    }
    const sum = (pick: (row: RollbackCensusBranch) => number) =>
      rows.reduce((total, row) => total + pick(row), 0);
    const blockers = Object.fromEntries(
      ROLLBACK_BLOCKERS.map((name) => [name, sum((row) => row.blockers[name])]),
    ) as Record<RollbackBlocker, number>;
    const blocking = ROLLBACK_BLOCKERS.filter((name) => blockers[name] > 0);
    return {
      mode: 'read-only',
      tenantId,
      processedAt: (options.now ?? new Date()).toISOString(),
      branches: rows,
      totals: {
        ...blockers,
        openRuns: sum((row) => row.info.openRuns),
        deliveredAwaitingSettlement: sum(
          (row) => row.info.deliveredAwaitingSettlement,
        ),
        receiptCorrections: sum((row) => row.info.receiptCorrections),
      },
      blocking,
      verdict: blocking.length === 0 ? 'GO' : 'NO_GO',
    };
  }

  private async branchCensus(
    tenantId: string,
    branchId: string,
  ): Promise<RollbackCensusBranch> {
    const [stops] = await this.prisma.$queryRaw<StopAggregate[]>(Prisma.sql`
      SELECT
        COALESCE(SUM(
          CASE
            WHEN d."status" <> 'DISPATCHED' THEN 0
            WHEN d."attemptEndedAt" IS NULL THEN 0
            ELSE 1
          END
        ), 0)::int AS "returningGoods",
        COALESCE(SUM(
          CASE
            WHEN d."attemptNo" < 2 THEN 0
            WHEN d."status" = 'DISPATCHED' THEN 1
            WHEN d."status" <> 'DELIVERED' THEN 0
            WHEN d."returnedAt" IS NULL THEN 1
            ELSE 0
          END
        ), 0)::int AS "redispatchedOpen",
        COALESCE(SUM(
          CASE
            WHEN d."attemptNo" < 1 THEN 0
            WHEN d."status" IN ('PENDING', 'ASSIGNED') THEN 1
            ELSE 0
          END
        ), 0)::int AS "awaitingRedispatch",
        COALESCE(SUM(
          CASE
            WHEN d."status" <> 'DELIVERED' THEN 0
            WHEN d."settledAt" IS NULL THEN 1
            ELSE 0
          END
        ), 0)::int AS "deliveredAwaitingSettlement"
      FROM "DeliveryOrder" d
      WHERE d."tenantId" = ${tenantId}
        AND d."branchId" = ${branchId}
    `);
    const [incidents] = await this.prisma.$queryRaw<IncidentAggregate[]>(
      Prisma.sql`
        SELECT
          (COUNT(*) FILTER (
            WHERE i."status" IN ('OPEN', 'IN_REVIEW', 'ROUTED')
          ))::int AS "activeIncidents",
          (COUNT(*) FILTER (
            WHERE i."goodsCustody" = 'WITH_COURIER'
          ))::int AS "goodsWithCourier"
        FROM "DeliveryIncident" i
        WHERE i."tenantId" = ${tenantId}
          AND i."branchId" = ${branchId}
      `,
    );
    // A declaracao da TENTATIVA ATUAL de uma parada ainda sem acerto. Uma
    // parada conta uma vez, por pior que seja a sua historia de revisoes.
    const [declarations] = await this.prisma.$queryRaw<
      Array<{ unreadable: number }>
    >(Prisma.sql`
      SELECT (COUNT(DISTINCT x."deliveryId"))::int AS "unreadable"
      FROM "DeliveryDoorDeclaration" x
      JOIN "DeliveryOrder" d
        ON d."tenantId" = x."tenantId"
       AND d."branchId" = x."branchId"
       AND d."id" = x."deliveryId"
      WHERE x."tenantId" = ${tenantId}
        AND x."branchId" = ${branchId}
        AND x."attemptNo" = d."attemptNo"
        AND d."settledAt" IS NULL
        AND d."status" <> 'CANCELLED'
        AND (
          CASE
            WHEN x."revision" > 1 THEN 1
            WHEN x."outcome" <> 'RECEIVED' THEN 1
            WHEN jsonb_array_length(x."parts") <> 1 THEN 1
            ELSE 0
          END
        ) = 1
    `);
    const [runs] = await this.prisma.$queryRaw<Array<{ openRuns: number }>>(
      Prisma.sql`
        SELECT (COUNT(*) FILTER (WHERE r."closedAt" IS NULL))::int AS "openRuns"
        FROM "DeliveryRun" r
        WHERE r."tenantId" = ${tenantId}
          AND r."branchId" = ${branchId}
      `,
    );
    const [corrections] = await this.prisma.$queryRaw<
      Array<{ receiptCorrections: number }>
    >(Prisma.sql`
      SELECT (COUNT(*) FILTER (
        WHERE v."kind" = 'COUNT_CORRECTION'
      ))::int AS "receiptCorrections"
      FROM "DeliveryRunReceiptRevision" v
      WHERE v."tenantId" = ${tenantId}
        AND v."branchId" = ${branchId}
    `);
    return {
      branchId,
      blockers: {
        returningGoods: stops?.returningGoods ?? 0,
        redispatchedOpen: stops?.redispatchedOpen ?? 0,
        awaitingRedispatch: stops?.awaitingRedispatch ?? 0,
        activeIncidents: incidents?.activeIncidents ?? 0,
        goodsWithCourier: incidents?.goodsWithCourier ?? 0,
        unreadableDoorDeclarations: declarations?.unreadable ?? 0,
      },
      info: {
        openRuns: runs?.openRuns ?? 0,
        deliveredAwaitingSettlement: stops?.deliveredAwaitingSettlement ?? 0,
        receiptCorrections: corrections?.receiptCorrections ?? 0,
      },
    };
  }
}
