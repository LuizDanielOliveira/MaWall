import type { PaymentMethod, Prisma } from '@prisma/client';
import type { Regionalization } from '@restaurant-os/money-core';
import type { CourierPayConfig } from './courier-pay';
import {
  buildCollectSummary,
  buildDeliveryRunDto,
  type DeliveryRunPhase,
  type RunHeadInput,
  type RunStopInput,
  type StopPlanKind,
  type StopUnknownReason,
} from './delivery-run-collect';
import {
  countOriginsOf,
  custodyOf,
  financialStateOf,
  receiptDeclarationRefOf,
  receiptRevisionsOf,
  shortCodeOf,
  type ReceiptCountView,
  type ReceiptCustody,
  type ReceiptDeclarationRef,
  type ReceiptPart,
  type ReceiptRevisionKind,
  type ReceiptRevisionRecord,
  type RunFinancialState,
  type StoredReceiptRevisionRow,
} from './delivery-run-receipt';
import {
  remunerationOf,
  type RunRemuneration,
} from './delivery-run-remuneration';
import type { DeliveryConfig } from './delivery-zones';

/**
 * O RECIBO CANONICO DA CORRIDA — a PROJECAO (Entregas V3 6.2), modulo PURO.
 *
 * Uma funcao monta o recibo que a doca, o caixa e (6.6) o portal leem: a
 * cabeca da corrida, as revisoes (da tabela e, antes delas, as do JSON v1 pelo
 * adaptador P2), as paradas e os nomes. Nada aqui le banco; o servico
 * (`DeliveryRunReceiptService`) busca as linhas e entrega.
 *
 * TRES REGRAS DE DINHEIRO, e onde cada uma e garantida:
 * - CUSTODIA E REMUNERACAO SAO IRMAS. `custody` (a especie da loja) vem de
 *   `delivery-run-receipt.ts`; `remuneration` (o que o entregador ganha) vem
 *   de `delivery-run-remuneration.ts`. Esta funcao so as poe lado a lado:
 *   nenhum campo combina as duas.
 * - "PAGO" NAO EXISTE: `remuneration.paid` e sempre `NOT_TRACKED` (P6).
 * - O ESTADO FINANCEIRO e o de `financialStateOf` (os sete da secao 7): a
 *   corrida recolhida com o caixa fechado e `PENDING_REGISTER_CLOSED` e nada
 *   nesta projecao diz "SETTLED" dela (FIN05).
 *
 * O PRE-RECOLHIMENTO e o MESMO nucleo do painel: sem revisao, `current` sai de
 * `buildCollectSummary` — o bloco `collect` do mapa e de `GET /runs/:id`.
 */

export type ReceiptActorKind = 'USER' | 'COURIER' | 'SYSTEM';

/** Quem fez. Na visao do entregador, so o tipo. */
export type ReceiptActor = {
  kind: ReceiptActorKind;
  id: string;
  name: string | null;
};

/** A linha da corrida como a projecao a le, com o entregador. */
export type RunReceiptHead = RunHeadInput & {
  id: string;
  dispatchedBy: string | null;
  returnedBy: string | null;
  returnSource: string | null;
  collectedBy: string | null;
  collectionSummary: Prisma.JsonValue | null;
  courier: { id: string; name: string };
};

/** A parada: a entrada do resumo, o codigo e o que a remuneracao mede. */
export type RunReceiptStop = RunStopInput & {
  code: string;
  totalTravelMeters: number | null;
  distanceMeters: number | null;
  plannedLegMeters: number | null;
  deliveryFeeCents: number | null;
  /** A taxa cotada (o "% da taxa" do entregador e sobre ela). */
  quotedFeeCents?: number | null;
};

/** De onde veio a forma eletronica que o recibo registra. */
export type ReceiptElectronicSource =
  'COURIER_DECLARED' | 'OPERATOR_RESOLVED' | 'ORDER_INTENT' | 'ORDER_METHOD';

/** O que prova o pre-pago (a mesma ordem de `prepaidProven`). */
export type ReceiptPrepaidProof =
  'BILL_ZERO_BALANCE' | 'PARTNER_APP' | 'PAYMENT_STATUS';

export type ReceiptStopView = {
  deliveryId: string;
  code: string;
  kind: StopPlanKind;
  remainingCents: number;
  parts: ReceiptPart[];
  declared: boolean;
  declaredTenderedCents: number | null;
  settled: boolean;
  paymentStatus: string;
  receivedCents: number | null;
  changeCents: number;
  /** TODAS as referencias desta parada, de todas as revisoes. */
  paymentIds: string[];
  cashRegisterId: string | null;
  /**
   * A declaracao da porta (identidade da revisao) que valia no fato — ou, antes
   * do recolhimento, a que o plano le agora. Referencia interna (equipe).
   */
  declaration: ReceiptDeclarationRef | null;
};

export type ReceiptElectronicView = {
  deliveryId: string;
  stopCode: string;
  method: PaymentMethod;
  cents: number;
  source: ReceiptElectronicSource;
  settled: boolean;
  paymentIds: string[];
};

export type ReceiptCurrent = {
  /** `REVISION`: a revisao cabeca. `LIVE`: o resumo antes do recolhimento. */
  source: 'REVISION' | 'LIVE';
  receiptId: string | null;
  receiptCode: string | null;
  seq: number | null;
  partial: boolean;
  custody: ReceiptCustody;
  electronic: ReceiptElectronicView[];
  prepaid: Array<{
    deliveryId: string;
    stopCode: string;
    cents: number | null;
    proof: ReceiptPrepaidProof;
  }>;
  notReceived: Array<{
    deliveryId: string;
    stopCode: string;
    remainingCents: number;
  }>;
  /** So antes do recolhimento: o recolhimento recusa parada desconhecida. */
  unknown: Array<{
    deliveryId: string;
    stopCode: string;
    remainingCents: number;
    reason: StopUnknownReason;
    declaredTenderedCents: number | null;
  }>;
  stops: ReceiptStopView[];
  /** As referencias do razao (staff): pagamentos, caixas e o comando. */
  ledgerRefs: {
    paymentIds: string[];
    cashRegisterIds: string[];
    commandId: string | null;
  };
};

export type ReceiptRevisionView = {
  receiptId: string;
  receiptCode: string;
  seq: number | null;
  kind: ReceiptRevisionKind;
  at: string | null;
  actor: ReceiptActor | null;
  supersedes: string | null;
  settlement: 'SETTLED' | 'PENDING';
  pendingReason: string | null;
  custody: ReceiptCustody;
  stopsChanged: Array<{ deliveryId: string; stopCode: string }>;
  partial: boolean;
  legacy: boolean;
};

export type RunReceiptProjection = {
  schema: 2;
  scope: 'STAFF';
  /** Alguma revisao veio do JSON v1 pelo adaptador (P2). */
  legacy: boolean;
  run: {
    id: string;
    code: string;
    courier: { id: string; name: string };
    dispatchedAt: string;
    dispatchedBy: ReceiptActor | null;
    phase: DeliveryRunPhase;
    stopCount: number;
    /** O If-Match do recolhimento (e, no 6.5, da correcao). */
    version: number;
  };
  /** Presenca, gesto, acerto e fechamento: quatro relogios, nunca um. */
  times: {
    courierReportedReturnAt: string | null;
    returnedAt: string | null;
    returnSource: string | null;
    returnedBy: ReceiptActor | null;
    collectedAt: string | null;
    collectedBy: ReceiptActor | null;
    settledAt: string | null;
    closedAt: string | null;
  };
  state: {
    financial: RunFinancialState;
    /** Compatibilidade: SETTLED | PENDING | null, lido da LINHA da corrida. */
    settlement: 'SETTLED' | 'PENDING' | null;
    pendingReason: string | null;
  };
  current: ReceiptCurrent;
  /** Do mais antigo ao mais recente; nunca fundidas. */
  revisions: ReceiptRevisionView[];
  /** Bloco IRMAO da custodia. Nada o combina com ela. */
  remuneration: RunRemuneration;
};

export type RunReceiptProjectionInput = {
  head: RunReceiptHead;
  stops: readonly RunReceiptStop[];
  revisionRows: readonly StoredReceiptRevisionRow[];
  /** id do usuario -> nome (staff). Vazio na leitura do entregador. */
  names: ReadonlyMap<string, string>;
  pay: {
    config: CourierPayConfig;
    deliveryConfig: DeliveryConfig | null;
    regionalization?: Pick<Regionalization, 'locale' | 'currency'>;
  };
};

export function buildRunReceiptProjection(
  input: RunReceiptProjectionInput,
): RunReceiptProjection {
  const { head, stops, names } = input;
  const records = receiptRevisionsOf({
    rows: input.revisionRows,
    legacySummary: head.collectionSummary,
    collectedAt: head.collectedAt,
    closedAt: head.closedAt,
  });
  const dto = buildDeliveryRunDto(head, stops);
  const rowById = new Map(stops.map((stop) => [stop.deliveryId, stop]));
  const codes = new Map<string, string>();
  for (const record of records) {
    for (const stop of record.body?.stops ?? []) {
      codes.set(stop.deliveryId, stop.code);
    }
  }
  for (const stop of stops) codes.set(stop.deliveryId, stop.code);
  const codeOf = (deliveryId: string) => codes.get(deliveryId) ?? '';
  const actorOf = (id: string | null) => receiptActorOf(id, names, head);
  const origins = countOriginsOf(records);
  const headRecord = records.at(-1) ?? null;

  return {
    schema: 2,
    scope: 'STAFF',
    legacy: records.some((record) => record.legacy),
    run: {
      id: head.id,
      code: shortCodeOf(head.id),
      courier: { id: head.courier.id, name: head.courier.name },
      dispatchedAt: head.dispatchedAt.toISOString(),
      dispatchedBy: actorOf(head.dispatchedBy),
      phase: dto.phase,
      stopCount: stops.length,
      version: head.version,
    },
    times: {
      courierReportedReturnAt: dto.courierReportedReturnAt,
      returnedAt: dto.returnedAt,
      returnSource: head.returnSource,
      returnedBy: actorOf(head.returnedBy),
      collectedAt: head.collectedAt?.toISOString() ?? null,
      collectedBy: actorOf(head.collectedBy),
      settledAt: head.closedAt?.toISOString() ?? null,
      closedAt: head.closedAt?.toISOString() ?? null,
    },
    state: {
      financial: financialStateOf(head, records),
      settlement: head.closedAt
        ? 'SETTLED'
        : head.collectedAt
          ? 'PENDING'
          : null,
      pendingReason: head.settlementPendingReason,
    },
    current: headRecord
      ? currentFromRevision(
          headRecord,
          origins.at(-1) ?? null,
          records,
          rowById,
          codeOf,
        )
      : liveCurrent(head, stops, rowById, codeOf),
    revisions: records.map((record, index) => ({
      receiptId: record.id,
      receiptCode: shortCodeOf(record.id),
      seq: record.seq,
      kind: record.kind,
      at: record.at,
      actor: actorOf(record.actorId),
      supersedes: record.supersedesId,
      settlement: record.settlement,
      pendingReason: record.settlementPendingReason,
      custody: custodyOf(record, origins[index]),
      stopsChanged: (record.body?.stopsChanged ?? []).map((deliveryId) => ({
        deliveryId,
        stopCode: codeOf(deliveryId),
      })),
      partial: record.partial,
      legacy: record.legacy,
    })),
    remuneration: remunerationOf({
      stops: stops.map((stop) => ({
        deliveryId: stop.deliveryId,
        code: stop.code,
        status: stop.status,
        totalTravelMeters: stop.totalTravelMeters,
        distanceMeters: stop.distanceMeters,
        plannedLegMeters: stop.plannedLegMeters,
        deliveryFeeCents: stop.deliveryFeeCents,
        quotedFeeCents: stop.quotedFeeCents ?? null,
      })),
      payConfig: input.pay.config,
      deliveryConfig: input.pay.deliveryConfig,
      regionalization: input.pay.regionalization,
      returned: dto.returnedAt !== null,
    }),
  };
}

/**
 * QUEM FEZ, pelo id gravado. `courier:<id>` e `system:<job>` sao os atores de
 * dominio do incremento 2; o resto e o `sub` de um usuario, com o nome do
 * lote unico de nomes (nulo quando nao se sabe — nunca o id no lugar do nome).
 */
export function receiptActorOf(
  id: string | null,
  names: ReadonlyMap<string, string>,
  head: Pick<RunReceiptHead, 'courier'>,
): ReceiptActor | null {
  if (!id) return null;
  if (id.startsWith('courier:')) {
    const courierId = id.slice('courier:'.length);
    return {
      kind: 'COURIER',
      id: courierId,
      name: courierId === head.courier.id ? head.courier.name : null,
    };
  }
  if (id.startsWith('system:')) {
    return { kind: 'SYSTEM', id: id.slice('system:'.length), name: null };
  }
  return { kind: 'USER', id, name: names.get(id) ?? null };
}

/**
 * Os ids de USUARIO que a projecao vai nomear (um lote so, staff). O ator das
 * revisoes do legado e o `collectedBy` do v1 — o mesmo da linha da corrida
 * (first-write-wins), ja na lista.
 */
export function receiptUserIdsOf(
  head: Pick<RunReceiptHead, 'dispatchedBy' | 'returnedBy' | 'collectedBy'>,
  revisionRows: readonly Pick<StoredReceiptRevisionRow, 'actorId'>[],
): string[] {
  const ids = [
    head.dispatchedBy,
    head.returnedBy,
    head.collectedBy,
    ...revisionRows.map((row) => row.actorId),
  ].filter(
    (id): id is string =>
      typeof id === 'string' &&
      id.length > 0 &&
      !id.startsWith('courier:') &&
      !id.startsWith('system:'),
  );
  return [...new Set(ids)].sort();
}

function electronicSourceOf(
  row: RunReceiptStop | undefined,
  method: PaymentMethod,
  declared: boolean,
  viaStopPath: boolean,
): ReceiptElectronicSource {
  if (viaStopPath) return 'OPERATOR_RESOLVED';
  if (declared) {
    return row?.courierDeclaredPaymentMethod === method
      ? 'COURIER_DECLARED'
      : 'OPERATOR_RESOLVED';
  }
  return row?.ticket?.paymentIntent ? 'ORDER_INTENT' : 'ORDER_METHOD';
}

function prepaidOf(row: RunReceiptStop | undefined): {
  cents: number | null;
  proof: ReceiptPrepaidProof;
} {
  if (!row) return { cents: null, proof: 'PAYMENT_STATUS' };
  if (row.bill)
    return { cents: row.bill.paidCents, proof: 'BILL_ZERO_BALANCE' };
  return {
    cents: row.totalCents,
    proof: row.partnerPrepaid ? 'PARTNER_APP' : 'PAYMENT_STATUS',
  };
}

function currentFromRevision(
  head: ReceiptRevisionRecord,
  origin: { seq: number | null; receiptId: string } | null,
  records: readonly ReceiptRevisionRecord[],
  rowById: ReadonlyMap<string, RunReceiptStop>,
  codeOf: (deliveryId: string) => string,
): ReceiptCurrent {
  // As referencias de cada parada ao longo de TODAS as revisoes: o acerto de
  // uma parada ja acertada antes aparece como SETTLED sem referencia nova.
  const paymentsByStop = new Map<string, string[]>();
  const registers = new Set<string>();
  for (const record of records) {
    for (const id of record.cashRegisterIds) registers.add(id);
    for (const stop of record.body?.stops ?? []) {
      const known = paymentsByStop.get(stop.deliveryId) ?? [];
      for (const id of stop.paymentIds) {
        if (!known.includes(id)) known.push(id);
      }
      paymentsByStop.set(stop.deliveryId, known);
      if (stop.cashRegisterId && stop.paymentIds.length > 0) {
        registers.add(stop.cashRegisterId);
      }
    }
  }
  const body = head.body;
  const bodyStops = body?.stops ?? [];
  const settledById = new Map(
    bodyStops.map((stop) => [stop.deliveryId, stop.settled]),
  );
  const viaStopPath = head.kind === 'STOP_CLOSURE';
  return {
    source: 'REVISION',
    receiptId: head.id,
    receiptCode: shortCodeOf(head.id),
    seq: head.seq,
    partial: head.partial,
    custody: custodyOf(head, origin),
    electronic: (body?.electronic ?? []).map((entry) => ({
      deliveryId: entry.deliveryId,
      stopCode: codeOf(entry.deliveryId),
      method: entry.method,
      cents: entry.cents,
      source: electronicSourceOf(
        rowById.get(entry.deliveryId),
        entry.method,
        entry.declared,
        viaStopPath,
      ),
      settled: settledById.get(entry.deliveryId) ?? false,
      paymentIds: [...(paymentsByStop.get(entry.deliveryId) ?? [])],
    })),
    prepaid: bodyStops
      .filter((stop) => stop.kind === 'PREPAID')
      .map((stop) => ({
        deliveryId: stop.deliveryId,
        stopCode: stop.code,
        ...prepaidOf(rowById.get(stop.deliveryId)),
      })),
    notReceived: (body?.notReceived ?? []).map((item) => ({
      deliveryId: item.deliveryId,
      stopCode: codeOf(item.deliveryId),
      remainingCents: item.remainingCents,
    })),
    unknown: [],
    stops: bodyStops.map((stop) => ({
      deliveryId: stop.deliveryId,
      code: stop.code,
      kind: stop.kind,
      remainingCents: stop.remainingCents,
      parts: stop.parts.map((part) => ({ ...part })),
      declared: stop.declared,
      declaredTenderedCents: stop.declaredTenderedCents,
      settled: stop.settled,
      paymentStatus: stop.paymentStatus,
      receivedCents: stop.receivedCents,
      changeCents: stop.changeCents,
      paymentIds: [...(paymentsByStop.get(stop.deliveryId) ?? [])],
      cashRegisterId: stop.cashRegisterId,
      declaration: stop.declaration ? { ...stop.declaration } : null,
    })),
    ledgerRefs: {
      paymentIds: [...paymentsByStop.values()].flat(),
      cashRegisterIds: [...registers].sort(),
      commandId: head.commandId,
    },
  };
}

/**
 * ANTES DO RECOLHIMENTO: o resumo ao vivo, pelo MESMO nucleo do painel e de
 * `GET /delivery/runs/:id`. O esperado aqui e o numero do botao.
 */
function liveCurrent(
  head: RunReceiptHead,
  stops: readonly RunReceiptStop[],
  rowById: ReadonlyMap<string, RunReceiptStop>,
  codeOf: (deliveryId: string) => string,
): ReceiptCurrent {
  const { collect, plan } = buildCollectSummary(stops, head);
  return {
    source: 'LIVE',
    receiptId: null,
    receiptCode: null,
    seq: null,
    partial: false,
    custody: {
      expectedCashCents: collect.expectedCashCents,
      cashSalesCents: collect.cashSalesCents,
      changeFundCents: head.changeFundCents,
      changeFundReturnedCents: null,
      count: null,
    },
    electronic: collect.electronic.map((entry) => ({
      deliveryId: entry.deliveryId,
      stopCode: codeOf(entry.deliveryId),
      method: entry.method,
      cents: entry.cents,
      source: electronicSourceOf(
        rowById.get(entry.deliveryId),
        entry.method,
        entry.declared,
        false,
      ),
      settled: false,
      paymentIds: [],
    })),
    prepaid: plan
      .filter((item) => item.kind === 'PREPAID')
      .map((item) => ({
        deliveryId: item.deliveryId,
        stopCode: codeOf(item.deliveryId),
        ...prepaidOf(rowById.get(item.deliveryId)),
      })),
    notReceived: [],
    unknown: collect.unknown.map((item) => ({
      deliveryId: item.deliveryId,
      stopCode: codeOf(item.deliveryId),
      remainingCents: item.remainingCents,
      reason: item.reason,
      declaredTenderedCents: item.declaredTenderedCents,
    })),
    stops: plan.map((item) => {
      const row = rowById.get(item.deliveryId);
      return {
        deliveryId: item.deliveryId,
        code: codeOf(item.deliveryId),
        kind: item.kind,
        remainingCents: item.remainingCents,
        parts: item.parts.map((part) => ({ ...part })),
        declared: item.declared,
        declaredTenderedCents: item.declaredTenderedCents,
        settled: row?.settledAt != null,
        paymentStatus: row?.paymentStatus ?? '',
        receivedCents: row?.amountReceivedCents ?? null,
        changeCents: row?.changeCents ?? 0,
        paymentIds: [],
        cashRegisterId: null,
        declaration: receiptDeclarationRefOf(row?.declaration),
      };
    }),
    ledgerRefs: { paymentIds: [], cashRegisterIds: [], commandId: null },
  };
}

// ---------------------------------------------------------------------------
// A COMPATIBILIDADE v1 (P1): os campos que a doca de hoje le, por uma versao
// ---------------------------------------------------------------------------

export type RunReceiptV1Fields = {
  receiptId: string | null;
  runId: string;
  collectedAt: string | null;
  /** O `sub` do operador (v1). A tela nova le `times.collectedBy.name`. */
  collectedBy: string | null;
  closedAt: string | null;
  settlementPendingReason: string | null;
  summary: Prisma.JsonValue | null;
};

/**
 * Os campos do recibo v1, exatamente como `GET .../receipt` os devolvia:
 * `closed`, `settlement` e `settlementPendingReason` do JSON relidos da LINHA
 * da corrida (o fechamento pelo caminho unitario nao reescreve o JSON).
 */
export function receiptV1FieldsOf(
  head: Pick<
    RunReceiptHead,
    | 'id'
    | 'collectedAt'
    | 'collectedBy'
    | 'collectionReceiptId'
    | 'collectionSummary'
    | 'closedAt'
    | 'settlementPendingReason'
  >,
  currentReceiptId: string | null,
): RunReceiptV1Fields {
  const closed = head.closedAt !== null;
  const stored = head.collectionSummary;
  const summary: Prisma.JsonValue | null =
    stored && typeof stored === 'object' && !Array.isArray(stored)
      ? {
          ...stored,
          closed,
          settlement: closed ? 'SETTLED' : 'PENDING',
          settlementPendingReason: head.settlementPendingReason,
        }
      : stored;
  return {
    receiptId: head.collectionReceiptId ?? currentReceiptId,
    runId: head.id,
    collectedAt: head.collectedAt?.toISOString() ?? null,
    collectedBy: head.collectedBy,
    closedAt: head.closedAt?.toISOString() ?? null,
    settlementPendingReason: head.settlementPendingReason,
    summary,
  };
}

// ---------------------------------------------------------------------------
// A VISAO DO ENTREGADOR (P4): uma projecao da projecao, que TIRA campos
// ---------------------------------------------------------------------------

export type CourierReceiptActor = { kind: ReceiptActorKind };
export type CourierReceiptCount = Omit<ReceiptCountView, 'reason'>;
export type CourierReceiptCustody = Omit<ReceiptCustody, 'count'> & {
  count: CourierReceiptCount | null;
};

export type CourierRunReceiptView = {
  schema: 2;
  scope: 'COURIER';
  legacy: boolean;
  run: {
    id: string;
    code: string;
    dispatchedAt: string;
    dispatchedBy: CourierReceiptActor | null;
    phase: DeliveryRunPhase;
    stopCount: number;
    version: number;
  };
  times: {
    courierReportedReturnAt: string | null;
    returnedAt: string | null;
    returnSource: string | null;
    returnedBy: CourierReceiptActor | null;
    collectedAt: string | null;
    collectedBy: CourierReceiptActor | null;
    settledAt: string | null;
    closedAt: string | null;
  };
  state: RunReceiptProjection['state'];
  current: {
    source: ReceiptCurrent['source'];
    receiptId: string | null;
    receiptCode: string | null;
    seq: number | null;
    partial: boolean;
    custody: CourierReceiptCustody;
    electronic: Array<Omit<ReceiptElectronicView, 'paymentIds'>>;
    prepaid: ReceiptCurrent['prepaid'];
    notReceived: ReceiptCurrent['notReceived'];
    unknown: ReceiptCurrent['unknown'];
    stops: Array<
      Omit<ReceiptStopView, 'paymentIds' | 'cashRegisterId' | 'declaration'>
    >;
  };
  revisions: Array<{
    receiptId: string;
    receiptCode: string;
    seq: number | null;
    kind: ReceiptRevisionKind;
    at: string | null;
    actor: CourierReceiptActor | null;
    supersedes: string | null;
    settlement: 'SETTLED' | 'PENDING';
    pendingReason: string | null;
    custody: CourierReceiptCustody;
    stopsChanged: ReceiptRevisionView['stopsChanged'];
    partial: boolean;
    legacy: boolean;
  }>;
  remuneration: RunRemuneration;
};

/**
 * O QUE O ENTREGADOR VE DO PROPRIO RECIBO (P4). Uma projecao da projecao: ela
 * so COPIA ou OMITE campos — nenhum numero e recalculado aqui, entao todo
 * numero que o entregador ve e identico ao da equipe. Fica de fora: quem
 * operou (id e nome; so o tipo do ator fica), o texto do motivo (so
 * `hasReason`), as referencias do razao (pagamentos, caixas, comando), a
 * identidade interna da declaracao da porta e o nome do proprio entregador.
 * A lista e de INCLUSAO: um campo novo na
 * projecao da equipe nao chega aqui sem alguem decidir.
 */
export function toCourierView(
  projection: RunReceiptProjection,
): CourierRunReceiptView {
  const { run, times, current } = projection;
  return {
    schema: 2,
    scope: 'COURIER',
    legacy: projection.legacy,
    run: {
      id: run.id,
      code: run.code,
      dispatchedAt: run.dispatchedAt,
      dispatchedBy: kindOnly(run.dispatchedBy),
      phase: run.phase,
      stopCount: run.stopCount,
      version: run.version,
    },
    times: {
      courierReportedReturnAt: times.courierReportedReturnAt,
      returnedAt: times.returnedAt,
      returnSource: times.returnSource,
      returnedBy: kindOnly(times.returnedBy),
      collectedAt: times.collectedAt,
      collectedBy: kindOnly(times.collectedBy),
      settledAt: times.settledAt,
      closedAt: times.closedAt,
    },
    state: {
      financial: projection.state.financial,
      settlement: projection.state.settlement,
      pendingReason: projection.state.pendingReason,
    },
    current: {
      source: current.source,
      receiptId: current.receiptId,
      receiptCode: current.receiptCode,
      seq: current.seq,
      partial: current.partial,
      custody: courierCustody(current.custody),
      electronic: current.electronic.map((entry) => ({
        deliveryId: entry.deliveryId,
        stopCode: entry.stopCode,
        method: entry.method,
        cents: entry.cents,
        source: entry.source,
        settled: entry.settled,
      })),
      prepaid: current.prepaid.map((entry) => ({ ...entry })),
      notReceived: current.notReceived.map((entry) => ({ ...entry })),
      unknown: current.unknown.map((entry) => ({ ...entry })),
      stops: current.stops.map((stop) => ({
        deliveryId: stop.deliveryId,
        code: stop.code,
        kind: stop.kind,
        remainingCents: stop.remainingCents,
        parts: stop.parts.map((part) => ({ ...part })),
        declared: stop.declared,
        declaredTenderedCents: stop.declaredTenderedCents,
        settled: stop.settled,
        paymentStatus: stop.paymentStatus,
        receivedCents: stop.receivedCents,
        changeCents: stop.changeCents,
      })),
    },
    revisions: projection.revisions.map((revision) => ({
      receiptId: revision.receiptId,
      receiptCode: revision.receiptCode,
      seq: revision.seq,
      kind: revision.kind,
      at: revision.at,
      actor: kindOnly(revision.actor),
      supersedes: revision.supersedes,
      settlement: revision.settlement,
      pendingReason: revision.pendingReason,
      custody: courierCustody(revision.custody),
      stopsChanged: revision.stopsChanged.map((entry) => ({ ...entry })),
      partial: revision.partial,
      legacy: revision.legacy,
    })),
    remuneration: {
      state: projection.remuneration.state,
      cents: projection.remuneration.cents,
      calculatedCents: projection.remuneration.calculatedCents,
      model: projection.remuneration.model,
      perStop: projection.remuneration.perStop.map((entry) => ({ ...entry })),
      reasons: projection.remuneration.reasons.map((entry) => ({ ...entry })),
      paid: projection.remuneration.paid,
    },
  };
}

function kindOnly(actor: ReceiptActor | null): CourierReceiptActor | null {
  return actor ? { kind: actor.kind } : null;
}

function courierCustody(custody: ReceiptCustody): CourierReceiptCustody {
  return {
    expectedCashCents: custody.expectedCashCents,
    cashSalesCents: custody.cashSalesCents,
    changeFundCents: custody.changeFundCents,
    changeFundReturnedCents: custody.changeFundReturnedCents,
    count: custody.count
      ? {
          kind: custody.count.kind,
          countedCashCents: custody.count.countedCashCents,
          differenceCents: custody.count.differenceCents,
          hasReason: custody.count.hasReason,
          fromSeq: custody.count.fromSeq,
          fromReceiptId: custody.count.fromReceiptId,
        }
      : null,
  };
}

// ---------------------------------------------------------------------------
// O HISTORICO: uma linha por corrida, sem paradas e sem PII
// ---------------------------------------------------------------------------

export type RunHistoryItem = {
  runId: string;
  code: string;
  courier: { id: string; name: string };
  dispatchedAt: string;
  returnedAt: string | null;
  collectedAt: string | null;
  closedAt: string | null;
  stopCount: number;
  financialState: RunFinancialState;
  pendingReason: string | null;
  expectedCashCents: number | null;
  countedCashCents: number | null;
  differenceCents: number | null;
  revisionCount: number;
  latestReceiptId: string | null;
  legacy: boolean;
};

/**
 * A linha do historico, pelas MESMAS funcoes do recibo: as revisoes de
 * `receiptRevisionsOf` e o estado de `financialStateOf`. Os numeros sao os da
 * revisao cabeca — os mesmos que `current.custody` do recibo mostra.
 */
export function runHistoryItemOf(input: {
  run: {
    id: string;
    courier: { id: string; name: string };
    dispatchedAt: Date;
    returnedAt: Date | null;
    collectedAt: Date | null;
    closedAt: Date | null;
    settlementPendingReason: string | null;
    collectionSummary: Prisma.JsonValue | null;
  };
  revisionRows: readonly StoredReceiptRevisionRow[];
  stopCount: number;
}): RunHistoryItem {
  const { run } = input;
  const records = receiptRevisionsOf({
    rows: input.revisionRows,
    legacySummary: run.collectionSummary,
    collectedAt: run.collectedAt,
    closedAt: run.closedAt,
  });
  const head = records.at(-1) ?? null;
  return {
    runId: run.id,
    code: shortCodeOf(run.id),
    courier: { id: run.courier.id, name: run.courier.name },
    dispatchedAt: run.dispatchedAt.toISOString(),
    returnedAt: run.returnedAt?.toISOString() ?? null,
    collectedAt: run.collectedAt?.toISOString() ?? null,
    closedAt: run.closedAt?.toISOString() ?? null,
    stopCount: input.stopCount,
    financialState: financialStateOf(run, records),
    pendingReason: run.settlementPendingReason,
    expectedCashCents: head?.expectedCashCents ?? null,
    countedCashCents: head?.countedCashCents ?? null,
    differenceCents: head?.differenceCents ?? null,
    revisionCount: records.length,
    latestReceiptId: head?.id ?? null,
    legacy: records.some((record) => record.legacy),
  };
}
