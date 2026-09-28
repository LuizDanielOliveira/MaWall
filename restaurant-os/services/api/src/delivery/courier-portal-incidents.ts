import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../database/prisma.service';
import {
  ACTIVE_INCIDENT_STATUSES,
  deliveryIncidentFacts,
  MONEY_PENDING_INCIDENT_KINDS,
  PAYMENT_INCIDENT_KINDS,
  type CourierIncidentStage,
  type DeliveryIncidentResolution,
  type DeliveryIncidentStatus,
} from './delivery-incident';
import {
  appendIncidentEntryWithin,
  bumpIncidentWithin,
  incidentNotice,
  lockIncidentsWithin,
  type IncidentNotice,
} from './delivery-incident-write';

/**
 * AS OCORRENCIAS NA VISTA DO PORTAL (Entregas V3 4.5) — o que o celular do
 * entregador le delas, e o carimbo "recebida no celular" da instrucao.
 *
 * TUDO O QUE ESTE MODULO LE ESTA NO INVENTARIO DA PROJECAO
 * (`COURIER_PORTAL_PROJECTION` em `courier-link.service.ts`): a ocorrencia pelo
 * `COURIER_PORTAL_INCIDENT_SELECT` — exatamente as colunas que o gatilho da
 * migration `20260928140000` observa —, filtrando por entregador, parada,
 * corrida, tipo, estado e custodia; a entrega pelo `COURIER_PORTAL_GOODS_SELECT`;
 * a corrida pelo `COURIER_PORTAL_SETTLEMENT_RUN_SELECT`. Uma coluna a mais aqui
 * sem o gatilho seria uma mudanca que a tela descartaria como "mais velha".
 *
 * O TEXTO: a instrucao da loja desce (e para ele ler); a nota que ELE escreveu
 * nao volta (ja esta com ele), e nada de `seenBy`, `instructionBy`,
 * `resolvedBy` ou `resolutionRef`.
 */

/** A ocorrencia como o portal a le — a lista do gatilho, sem texto de relato. */
export const COURIER_PORTAL_INCIDENT_SELECT = {
  id: true,
  deliveryId: true,
  runId: true,
  attemptNo: true,
  kind: true,
  intentId: true,
  status: true,
  notifiedAt: true,
  seenAt: true,
  instruction: true,
  instructionSeq: true,
  instructionAt: true,
  instructionAckAt: true,
  resolution: true,
  resolvedAt: true,
  goodsCustody: true,
  version: true,
} satisfies Prisma.DeliveryIncidentSelect;

type PortalIncidentRow = Prisma.DeliveryIncidentGetPayload<{
  select: typeof COURIER_PORTAL_INCIDENT_SELECT;
}>;

/**
 * As paradas que a vista cita FORA da lista de paradas abertas: a comida que
 * volta de uma parada cancelada na rua e a pendencia de acerto de uma corrida
 * ja recolhida. So identidade e codigo — nunca cliente nem endereco.
 */
export const COURIER_PORTAL_GOODS_SELECT = {
  id: true,
  code: true,
  orderId: true,
} satisfies Prisma.DeliveryOrderSelect;

/** A corrida recolhida com acerto pendente (INC07): so o que a vista diz. */
export const COURIER_PORTAL_SETTLEMENT_RUN_SELECT = {
  id: true,
  collectedAt: true,
  closedAt: true,
  settlementPendingReason: true,
} satisfies Prisma.DeliveryRunSelect;

/** Por quanto tempo a pendencia de acerto de uma corrida recolhida aparece. */
export const COURIER_PORTAL_SETTLEMENT_WINDOW_MS = 24 * 60 * 60 * 1_000;
/** Teto de ocorrencias lidas por retrato (paradas abertas, corrida, volta). */
const PORTAL_INCIDENT_ROWS = 200;

const ACTIVE = [...ACTIVE_INCIDENT_STATUSES] as string[];
const PAYMENT_KINDS: readonly string[] = PAYMENT_INCIDENT_KINDS;

export type CourierPortalIncident = {
  id: string;
  /** A intencao do relato: a tela confirma o envio incerto por ela (INC05). */
  intentId: string | null;
  kind: string;
  status: string;
  /**
   * A FAIXA DO CARTAO (§2.2): `SENT` "Enviado a loja", `NOTIFIED` "Loja
   * avisada", `SEEN` "Em analise pela loja", `ROUTED` "A loja esta
   * resolvendo", `RESOLVED` a resolucao. Tres fatos separados — notificada,
   * vista, resolvida — e nenhum implica o outro.
   */
  stage: CourierIncidentStage;
  notifiedAt: string | null;
  seenAt: string | null;
  /** A instrucao da loja e se ELE ja tocou "Entendi" nela. */
  instruction: {
    text: string;
    seq: number;
    at: string;
    acked: boolean;
    ackedAt: string | null;
  } | null;
  resolution: { code: DeliveryIncidentResolution; at: string | null } | null;
  /** A comida com ele (`WITH_COURIER`) ou ja na loja. */
  goodsCustody: string | null;
  version: number;
};

export function courierIncidentView(
  row: PortalIncidentRow,
): CourierPortalIncident {
  const facts = deliveryIncidentFacts({
    status: row.status as DeliveryIncidentStatus,
    notifiedAt: row.notifiedAt,
    seenAt: row.seenAt,
    instructionSeq: row.instructionSeq,
    instructionAt: row.instructionAt,
    // "Recebida no celular" e fato da LOJA sobre a leitura dele; o portal nao
    // o mostra (e nao o le: o gatilho nao observa a coluna).
    instructionFetchedAt: null,
    instructionAckAt: row.instructionAckAt,
    resolution: row.resolution as DeliveryIncidentResolution | null,
    resolvedAt: row.resolvedAt,
  });
  return {
    id: row.id,
    intentId: row.intentId,
    kind: row.kind,
    status: row.status,
    stage: facts.courierStage,
    notifiedAt: row.notifiedAt?.toISOString() ?? null,
    seenAt: row.seenAt?.toISOString() ?? null,
    instruction:
      facts.instruction && row.instruction
        ? {
            text: row.instruction,
            seq: facts.instruction.seq,
            at: facts.instruction.sentAt,
            acked: facts.instruction.acked,
            ackedAt: facts.instruction.ackedAt,
          }
        : null,
    resolution: facts.resolution,
    goodsCustody: row.goodsCustody,
    version: row.version,
  };
}

/** O que a vista da corrida ganha com as ocorrencias (INC03, INC07). */
export type CourierPortalGoodsToReturn = {
  deliveryId: string;
  code: string | null;
  /** A loja autorizou a volta, ou cancelou a entrega com a comida na rua. */
  reason: 'RETURN_AUTHORIZED' | 'CANCELLED_IN_ROUTE';
  incidentId: string;
};

export type CourierPortalSettlement = {
  runId: string;
  collectedAt: string | null;
  /** O motivo da pendencia da corrida (`settlementPendingReason`). */
  reason: string;
  pending: Array<{
    deliveryId: string;
    code: string | null;
    kind: string;
    incidentId: string;
    /** O que a conta ainda deve (nulo sem conta visivel). */
    openCents: number | null;
  }>;
};

export type PortalIncidentFacts = {
  /** As ocorrencias da TENTATIVA ATUAL de cada parada aberta, por parada. */
  byStop: Map<string, PortalIncidentRow[]>;
  /** As de nivel corrida (`COURIER_UNABLE`) das corridas da tela. */
  runLevel: PortalIncidentRow[];
  /** A comida ainda com ele, de qualquer parada (inclusive cancelada). */
  custody: PortalIncidentRow[];
  /** As entregas citadas fora das paradas abertas (codigo). */
  goods: Map<string, { id: string; code: string; orderId: string | null }>;
  settlementRun: {
    id: string;
    collectedAt: Date | null;
    closedAt: Date | null;
    settlementPendingReason: string | null;
  } | null;
  settlementIncidents: PortalIncidentRow[];
  settlementBills: Map<string, { totalCents: number; paidCents: number }>;
};

type SnapshotTx = Pick<
  Prisma.TransactionClient,
  'deliveryIncident' | 'deliveryOrder' | 'deliveryRun' | 'bill'
>;

/**
 * AS OCORRENCIAS NO RETRATO do portal (`readPortalSnapshot`, RepeatableRead):
 * consultas planas, escopadas por tenant, filial e ENTREGADOR (a ocorrencia
 * congela quem relatou), sem `include`.
 */
export async function readPortalIncidentsWithin(
  tx: SnapshotTx,
  run: { tenantId: string; branchId: string; courierId: string },
  input: {
    stops: ReadonlyArray<{ id: string; attemptNo: number }>;
    runIds: readonly string[];
    now: Date;
  },
): Promise<PortalIncidentFacts> {
  const stopIds = input.stops.map((stop) => stop.id);
  const [stopRows, runRows, custody, settlementRun] = await Promise.all([
    stopIds.length === 0
      ? Promise.resolve([] as PortalIncidentRow[])
      : tx.deliveryIncident.findMany({
          where: {
            tenantId: run.tenantId,
            branchId: run.branchId,
            courierId: run.courierId,
            deliveryId: { in: stopIds },
          },
          select: COURIER_PORTAL_INCIDENT_SELECT,
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          take: PORTAL_INCIDENT_ROWS,
        }),
    input.runIds.length === 0
      ? Promise.resolve([] as PortalIncidentRow[])
      : tx.deliveryIncident.findMany({
          where: {
            tenantId: run.tenantId,
            branchId: run.branchId,
            courierId: run.courierId,
            deliveryId: null,
            runId: { in: [...input.runIds] },
          },
          select: COURIER_PORTAL_INCIDENT_SELECT,
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          take: PORTAL_INCIDENT_ROWS,
        }),
    tx.deliveryIncident.findMany({
      where: {
        tenantId: run.tenantId,
        branchId: run.branchId,
        courierId: run.courierId,
        goodsCustody: 'WITH_COURIER',
      },
      select: COURIER_PORTAL_INCIDENT_SELECT,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: PORTAL_INCIDENT_ROWS,
    }),
    tx.deliveryRun.findFirst({
      where: {
        tenantId: run.tenantId,
        branchId: run.branchId,
        courierId: run.courierId,
        closedAt: null,
        settlementPendingReason: { not: null },
        collectedAt: {
          gte: new Date(
            input.now.getTime() - COURIER_PORTAL_SETTLEMENT_WINDOW_MS,
          ),
        },
      },
      select: COURIER_PORTAL_SETTLEMENT_RUN_SELECT,
      orderBy: [{ collectedAt: 'desc' }, { id: 'asc' }],
    }),
  ]);
  const attemptOf = new Map(
    input.stops.map((stop) => [stop.id, stop.attemptNo]),
  );
  const byStop = new Map<string, PortalIncidentRow[]>();
  for (const row of stopRows) {
    if (row.deliveryId === null) continue;
    if (attemptOf.get(row.deliveryId) !== row.attemptNo) continue;
    const list = byStop.get(row.deliveryId) ?? [];
    list.push(row);
    byStop.set(row.deliveryId, list);
  }
  const settlementIncidents = settlementRun
    ? await tx.deliveryIncident.findMany({
        where: {
          tenantId: run.tenantId,
          branchId: run.branchId,
          courierId: run.courierId,
          runId: settlementRun.id,
          status: { in: ACTIVE },
          kind: { in: [...MONEY_PENDING_INCIDENT_KINDS] },
        },
        select: COURIER_PORTAL_INCIDENT_SELECT,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: PORTAL_INCIDENT_ROWS,
      })
    : [];
  const goodsIds = [
    ...new Set(
      [...custody, ...settlementIncidents]
        .map((row) => row.deliveryId)
        .filter((id): id is string => id !== null),
    ),
  ];
  const goodsRows =
    goodsIds.length === 0
      ? []
      : await tx.deliveryOrder.findMany({
          where: {
            tenantId: run.tenantId,
            branchId: run.branchId,
            id: { in: goodsIds },
          },
          select: COURIER_PORTAL_GOODS_SELECT,
        });
  const goods = new Map(goodsRows.map((row) => [row.id, row]));
  const settlementOrderIds = settlementIncidents
    .map((row) => (row.deliveryId ? goods.get(row.deliveryId)?.orderId : null))
    .filter((id): id is string => !!id);
  const bills =
    settlementOrderIds.length === 0
      ? []
      : await tx.bill.findMany({
          where: {
            tenantId: run.tenantId,
            branchId: run.branchId,
            orderId: { in: settlementOrderIds },
          },
          select: { orderId: true, totalCents: true, paidCents: true },
        });
  const settlementBills = new Map<
    string,
    { totalCents: number; paidCents: number }
  >();
  for (const bill of bills) {
    if (bill.orderId) settlementBills.set(bill.orderId, bill);
  }
  return {
    byStop,
    runLevel: runRows,
    custody,
    goods,
    settlementRun,
    settlementIncidents,
    settlementBills,
  };
}

/**
 * A TENTATIVA ENCERRADA PELA LOJA, lida da ocorrencia que a autorizou: a
 * resolvida com `RETURN_TO_STORE` e com a comida ainda com ele. Nula = a
 * tentativa segue.
 */
export function attemptEndedAtOf(
  rows: readonly PortalIncidentRow[],
): Date | null {
  let ended: Date | null = null;
  for (const row of rows) {
    if (
      row.status === 'RESOLVED' &&
      row.resolution === 'RETURN_TO_STORE' &&
      row.goodsCustody === 'WITH_COURIER' &&
      row.resolvedAt &&
      (ended === null || row.resolvedAt > ended)
    ) {
      ended = row.resolvedAt;
    }
  }
  return ended;
}

/** Ha ocorrencia ABERTA que nao e de pagamento nesta tentativa? */
export function hasOpenGoodsIncident(
  rows: readonly PortalIncidentRow[],
): boolean {
  return rows.some(
    (row) => ACTIVE.includes(row.status) && !PAYMENT_KINDS.includes(row.kind),
  );
}

export function goodsToReturnView(
  facts: PortalIncidentFacts,
): CourierPortalGoodsToReturn[] {
  return facts.custody
    .filter((row) => row.deliveryId !== null)
    .map((row) => ({
      deliveryId: row.deliveryId as string,
      code: facts.goods.get(row.deliveryId as string)?.code ?? null,
      reason:
        row.resolution === 'CANCELLED'
          ? ('CANCELLED_IN_ROUTE' as const)
          : ('RETURN_AUTHORIZED' as const),
      incidentId: row.id,
    }));
}

export function settlementView(
  facts: PortalIncidentFacts,
): CourierPortalSettlement | null {
  const run = facts.settlementRun;
  if (!run || !run.settlementPendingReason) return null;
  return {
    runId: run.id,
    collectedAt: run.collectedAt?.toISOString() ?? null,
    reason: run.settlementPendingReason,
    pending: facts.settlementIncidents
      .filter((row) => row.deliveryId !== null)
      .map((row) => {
        const good = facts.goods.get(row.deliveryId as string);
        const bill = good?.orderId
          ? facts.settlementBills.get(good.orderId)
          : undefined;
        return {
          deliveryId: row.deliveryId as string,
          code: good?.code ?? null,
          kind: row.kind,
          incidentId: row.id,
          openCents: bill
            ? Math.max(0, bill.totalCents - bill.paidCents)
            : null,
        };
      }),
  };
}

/**
 * "RECEBIDA NO CELULAR" (INC04): a primeira leitura do portal DEPOIS de uma
 * instrucao carimba `instructionFetchedAt`, com a entrada `INSTRUCTION_FETCHED`
 * no fio. Fora do retrato, e so onde ainda e nulo (a instrucao nova zera o
 * carimbo): a leitura comum nao escreve nada. A coluna NAO e observada pelo
 * gatilho da revisao do portal — carimbar a propria leitura nao acorda a tela
 * (sem laco) — e a versao nao sobe. A Central fica sabendo pelo aviso.
 */
export async function stampInstructionFetched(
  prisma: Pick<PrismaService, 'deliveryIncident' | '$transaction'>,
  run: { tenantId: string; branchId: string; courierId: string },
  incidentIds: readonly string[],
  now: Date,
): Promise<IncidentNotice[]> {
  if (incidentIds.length === 0) return [];
  const pending = await prisma.deliveryIncident.findMany({
    where: {
      tenantId: run.tenantId,
      branchId: run.branchId,
      courierId: run.courierId,
      id: { in: [...incidentIds] },
      instructionAt: { not: null },
      instructionFetchedAt: null,
    },
    select: { id: true },
  });
  const notices: IncidentNotice[] = [];
  for (const { id } of pending) {
    const stamped = await prisma.$transaction(async (tx) => {
      const [incident] = await lockIncidentsWithin(tx, run, [id]);
      if (
        !incident ||
        incident.courierId !== run.courierId ||
        incident.instruction === null ||
        incident.instructionFetchedAt !== null
      ) {
        return null;
      }
      const row = await bumpIncidentWithin(tx, incident, {
        data: { instructionFetchedAt: now },
        entry: null,
        now,
        bumpVersion: false,
      });
      await appendIncidentEntryWithin(tx, {
        tenantId: run.tenantId,
        branchId: run.branchId,
        incidentId: id,
        type: 'INSTRUCTION_FETCHED',
        actor: `courier:${run.courierId}`,
        data: { instructionSeq: incident.instructionSeq },
        now,
      });
      return row;
    });
    if (stamped) notices.push(incidentNotice(stamped));
  }
  return notices;
}
