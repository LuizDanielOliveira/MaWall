import { PaymentMethod, type Prisma } from '@prisma/client';
import type { StopPlanKind } from './delivery-run-collect';
import type { RunStopDeclarationInput } from './delivery-run-collect-plan';

/**
 * O RECIBO DA CORRIDA, REVISAO A REVISAO — modulo PURO (Entregas V3 6.1).
 *
 * O recibo deixou de ser um JSON reescrito a cada recolhimento
 * (`DeliveryRun.collectionSummary`) e passou a ser uma sequencia de revisoes
 * SO DE ACRESCIMO (`DeliveryRunReceiptRevision`), uma por fato de dinheiro da
 * corrida, gravada na mesma transacao do fato. Este arquivo decide, sem banco,
 * o que cada revisao diz: a contagem (`countKind`), o fundo devolvido, a
 * composicao do fechamento pelo caminho unitario e a resposta do recolhimento
 * reconstruida a partir de UMA revisao — a do proprio gesto.
 *
 * O que ele NAO faz: somar categorias num total geral (especie esperada,
 * pre-pago, eletronico e nao recebido nao se somam), inventar pagamento, ou
 * recalcular o plano do Recolher — esse continua em `delivery-run-collect.ts`,
 * o nucleo unico do resumo.
 */

export const RECEIPT_REVISION_KINDS = [
  'COLLECT',
  'SETTLEMENT',
  'STOP_SETTLEMENT',
  'STOP_CLOSURE',
  'COUNT_CORRECTION',
] as const;
export type ReceiptRevisionKind = (typeof RECEIPT_REVISION_KINDS)[number];

/**
 * DE ONDE VEIO O NUMERO CONTADO (projeto do incremento 6, secao 7).
 *
 * - `CONFIRMED_EXPECTED`: o clique unico, sem valor digitado, com esperado > 0.
 * - `COUNTED`: o operador digitou o valor contado.
 * - `NOT_APPLICABLE`: esperado zero e nada digitado — nada em especie. O recibo
 *   nunca imprime "Contado R$ 0,00".
 * - `CARRIED`: acerto (ou fechamento pela parada) sem contagem nova; o contado
 *   e o de antes, com o mesmo motivo.
 * - `CORRECTED`: correcao da contagem (6.5, `countCorrectionRevision`).
 * - `NONE`: fechada por baixas individuais, sem recolhimento.
 */
export const RECEIPT_COUNT_KINDS = [
  'CONFIRMED_EXPECTED',
  'COUNTED',
  'NOT_APPLICABLE',
  'CARRIED',
  'CORRECTED',
  'NONE',
] as const;
export type ReceiptCountKind = (typeof RECEIPT_COUNT_KINDS)[number];

/** Uma parcela gravada (ou planejada) de uma parada. */
export type ReceiptPart = {
  method: PaymentMethod;
  amountCents: number;
  tenderedCents: number;
  changeCents: number;
};

/** A parada no recibo. Sem PII: codigo, dinheiro, estado e referencias. */
export type ReceiptRevisionStop = {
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
  /** TODAS as parcelas gravadas desta parada (D-D), nao so a primeira. */
  paymentIds: string[];
  cashRegisterId: string | null;
  /**
   * A DECLARACAO DA PORTA que valia quando esta revisao foi escrita (Entregas
   * V3 4.x): a revisao mais recente da tentativa atual, por identidade — o
   * conteudo mora em `DeliveryDoorDeclaration`, so de acrescimo. Nula sem
   * declaracao (portal antigo, porta que nao pedia pagamento) e no legado.
   */
  declaration: ReceiptDeclarationRef | null;
};

/** A identidade de uma revisao da declaracao da porta. Sem PII, sem dinheiro. */
export type ReceiptDeclarationRef = { id: string; revision: number };

/**
 * A declaracao no recibo: SO a identidade da que o plano leu. Quem decide qual
 * vale (a tentativa atual, a revisao mais alta) e `runStopDeclarationOf`, o
 * mesmo caminho do Recolher — nunca uma segunda leitura da tabela.
 */
export function receiptDeclarationRefOf(
  declaration:
    Pick<RunStopDeclarationInput, 'id' | 'revision'> | null | undefined,
): ReceiptDeclarationRef | null {
  return declaration
    ? { id: declaration.id, revision: declaration.revision }
    : null;
}

/** A composicao gravada em `body` (schema 2). */
export type ReceiptRevisionBody = {
  schema: 2;
  /** Quando o entregador foi RECEBIDO (first-write-wins), ou nulo. */
  collectedAt: string | null;
  returnedAt: string | null;
  summaryVersion: string | null;
  alreadySettledCents: number;
  electronic: Array<{
    deliveryId: string;
    method: PaymentMethod;
    cents: number;
    declared: boolean;
  }>;
  notReceived: Array<{ deliveryId: string; remainingCents: number }>;
  /**
   * A CUSTODIA deste recolhimento (Entregas V3 4.4): dinheiro da porta que a
   * conta nao devia mais, guardado com o movimento de caixa e a ocorrencia de
   * conflito. Ausente nas revisoes de antes.
   */
  custody?: Array<{
    deliveryId: string;
    incidentId: string;
    amountCents: number;
    cashMovementId: string;
  }>;
  /**
   * RECEBIDO EM PARTE nesta revisao (Entregas V3 4.5, PAY03): o que entrou e
   * o que continua devendo, com os pagamentos. Ausente nas de antes.
   */
  partial?: Array<{
    deliveryId: string;
    receivedCents: number;
    openCents: number;
    paymentIds: string[];
  }>;
  /** A mercadoria que voltou e foi para nova tentativa (4.5). */
  goodsReturned?: Array<{ deliveryId: string; incidentIds: string[] }>;
  stops: ReceiptRevisionStop[];
  /** As paradas cujo acerto esta revisao descreve pela primeira vez. */
  stopsChanged: string[];
  /** A pendencia que o fechamento pelo caminho unitario encerrou. */
  resolvedPendingReason: string | null;
  /** A parada cuja baixa fechou a corrida (STOP_*), ou nulo (retorno). */
  closedByStopId: string | null;
  legacyMaterialized: boolean;
  /**
   * O recibo v1 (so JSON, anterior a esta tabela) que esta primeira revisao
   * sucede. Ele nao tem linha aqui; o adaptador de leitura (6.2) o mostra.
   */
  supersedesLegacyReceiptId: string | null;
};

/** As colunas da revisao, como o banco as recebe (menos escopo e ids). */
export type ReceiptRevisionColumns = {
  settlement: 'SETTLED' | 'PENDING';
  settlementPendingReason: string | null;
  expectedCashCents: number | null;
  countKind: ReceiptCountKind;
  countedCashCents: number | null;
  differenceCents: number | null;
  countReason: string | null;
  cashSalesCents: number;
  changeFundCents: number | null;
  prepaidCents: number;
  electronicCents: number;
  notReceivedCents: number;
  cashRegisterIds: string[];
  body: ReceiptRevisionBody;
};

// ---------------------------------------------------------------------------
// A CONTAGEM
// ---------------------------------------------------------------------------

export type ReceiptCount = {
  countKind: ReceiptCountKind;
  countedCashCents: number | null;
  differenceCents: number | null;
  countReason: string | null;
};

/**
 * A CONTAGEM DO RECOLHIMENTO (COLLECT/SETTLEMENT), a partir dos MESMOS numeros
 * que o recibo v1 grava (`receivedCashCents`, `note`). Aqui so se decide o
 * rotulo e o que e nulo — nunca um numero diferente do v1.
 *
 * `priorCountedCashCents`: `undefined` = nao houve recolhimento antes;
 * `null` = houve, e nao havia nada em especie (NOT_APPLICABLE).
 */
export function collectCountOf(input: {
  settlementOfPending: boolean;
  recounted: boolean;
  expectedCashCents: number;
  receivedCashCents: number;
  priorCountedCashCents: number | null | undefined;
  note: string | null;
}): ReceiptCount {
  const countReason = input.note?.trim() || null;
  const counted = (countKind: ReceiptCountKind): ReceiptCount => ({
    countKind,
    countedCashCents: input.receivedCashCents,
    differenceCents: input.receivedCashCents - input.expectedCashCents,
    countReason,
  });
  const nothingInCash: ReceiptCount = {
    countKind: 'NOT_APPLICABLE',
    countedCashCents: null,
    differenceCents: null,
    countReason,
  };
  if (input.recounted) return counted('COUNTED');
  if (input.settlementOfPending) {
    // Nada foi contado antes e nada e esperado agora: continua sem especie.
    if (input.priorCountedCashCents === null && input.expectedCashCents === 0) {
      return nothingInCash;
    }
    return counted('CARRIED');
  }
  return input.expectedCashCents > 0
    ? counted('CONFIRMED_EXPECTED')
    : nothingInCash;
}

/**
 * O FUNDO QUE VOLTOU E O QUE SOBROU DEPOIS DA RECEITA (26/09/2026, movido para
 * ca no 6.1 — D-E). A receita das paradas e a que foi gravada no razao — ela
 * nao encolhe porque a contagem veio curta. O que falta cai na custodia do
 * fundo de troco: fundo 30, esperado 100, contado 90 → 70 de receita, 20 de
 * fundo devolvido e 10 de diferenca registrada. Afirmar "fundo 30 devolvido"
 * com 90 na mao seria afirmar 100. Nunca negativo, nunca acima do fundo que
 * saiu; a sobra (contado acima do esperado) fica na diferenca.
 */
export function changeFundReturnedCents(input: {
  countedCashCents: number;
  cashSalesCents: number;
  changeFundCents: number;
}): number {
  return Math.min(
    Math.max(input.countedCashCents - input.cashSalesCents, 0),
    input.changeFundCents,
  );
}

// ---------------------------------------------------------------------------
// A RESPOSTA DO RECOLHIMENTO, DE UMA REVISAO
// ---------------------------------------------------------------------------

/** A resposta de `POST /delivery/runs/:runId/collect` (v1). */
export type CollectRunResult = {
  ok: true;
  receiptId: string;
  runId: string;
  collectedAt: string;
  returnedAt: string;
  settlement: 'SETTLED' | 'PENDING';
  settlementPendingReason: string | null;
  cashCollectedCents: number;
  changeFundReturnedCents: number;
  differenceCents: number;
  closed: boolean;
  stops: Array<{
    deliveryId: string;
    settled: boolean;
    paymentStatus: string;
    receivedCents: number | null;
    changeCents: number;
  }>;
};

/** A revisao como a recuperacao a le do banco. */
export type StoredReceiptRevision = {
  id: string;
  runId: string;
  kind: string;
  settlement: string;
  settlementPendingReason: string | null;
  countedCashCents: number | null;
  differenceCents: number | null;
  cashSalesCents: number;
  changeFundCents: number | null;
  body: Prisma.JsonValue;
};

/**
 * A RESPOSTA DO GESTO, RECONSTRUIDA DA REVISAO DELE (B03). A recuperacao de
 * uma resposta perdida acha a revisao pelo id do comando e devolve o que
 * AQUELE recolhimento respondeu — nao o recibo mais recente da corrida. Os
 * numeros sao os mesmos do v1: sem contagem (NOT_APPLICABLE) o v1 dizia zero.
 *
 * `null` quando a linha nao e de recolhimento (COLLECT/SETTLEMENT) ou o corpo
 * nao e o schema 2 — quem chama cai no adaptador v1.
 */
export function collectResultFromRevision(
  revision: StoredReceiptRevision,
): CollectRunResult | null {
  if (revision.kind !== 'COLLECT' && revision.kind !== 'SETTLEMENT') {
    return null;
  }
  const body = readRevisionBody(revision.body);
  if (!body || body.collectedAt === null || body.returnedAt === null) {
    return null;
  }
  const settlement = revision.settlement === 'SETTLED' ? 'SETTLED' : 'PENDING';
  const cashCollectedCents = revision.countedCashCents ?? 0;
  return {
    ok: true,
    receiptId: revision.id,
    runId: revision.runId,
    collectedAt: body.collectedAt,
    returnedAt: body.returnedAt,
    settlement,
    settlementPendingReason: revision.settlementPendingReason,
    cashCollectedCents,
    changeFundReturnedCents: changeFundReturnedCents({
      countedCashCents: cashCollectedCents,
      cashSalesCents: revision.cashSalesCents,
      changeFundCents: revision.changeFundCents ?? 0,
    }),
    differenceCents: revision.differenceCents ?? 0,
    closed: settlement === 'SETTLED',
    stops: body.stops.map((stop) => ({
      deliveryId: stop.deliveryId,
      settled: stop.settled,
      paymentStatus: stop.paymentStatus,
      receivedCents: stop.receivedCents,
      changeCents: stop.changeCents,
    })),
  };
}

/**
 * Le o corpo gravado. O banco garante `schema = 2` (CHECK); aqui so se confere
 * a forma do que a resposta usa, sem confiar num cast.
 */
export function readRevisionBody(
  value: Prisma.JsonValue,
): ReceiptRevisionBody | null {
  if (!isRecord(value) || value.schema !== 2) return null;
  if (!Array.isArray(value.stops)) return null;
  const read = only(value.stops, isRevisionStop);
  if (read.length !== value.stops.length) return null;
  // A declaracao e so identidade; qualquer outra forma (ou a chave ausente)
  // le como "sem declaracao" — nunca uma identidade inventada.
  const stops = read.map((stop) => ({
    ...stop,
    declaration: declarationRefFrom(
      (stop as { declaration?: unknown }).declaration,
    ),
  }));
  return {
    schema: 2,
    collectedAt: stringOrNull(value.collectedAt),
    returnedAt: stringOrNull(value.returnedAt),
    summaryVersion: stringOrNull(value.summaryVersion),
    alreadySettledCents: numberOr(value.alreadySettledCents, 0),
    electronic: Array.isArray(value.electronic)
      ? only(value.electronic, isElectronicEntry)
      : [],
    notReceived: Array.isArray(value.notReceived)
      ? only(value.notReceived, isNotReceivedEntry)
      : [],
    stops,
    stopsChanged: Array.isArray(value.stopsChanged)
      ? value.stopsChanged.filter(
          (item): item is string => typeof item === 'string',
        )
      : [],
    resolvedPendingReason: stringOrNull(value.resolvedPendingReason),
    closedByStopId: stringOrNull(value.closedByStopId),
    legacyMaterialized: value.legacyMaterialized === true,
    supersedesLegacyReceiptId: stringOrNull(value.supersedesLegacyReceiptId),
  };
}

// ---------------------------------------------------------------------------
// O FECHAMENTO PELO CAMINHO UNITARIO (D-C)
// ---------------------------------------------------------------------------

/** A parada relida na transacao do fechamento, com os pagamentos da conta. */
export type ClosureStopInput = {
  deliveryId: string;
  code: string;
  status: string;
  settledAt: Date | null;
  paymentStatus: string;
  amountReceivedCents: number | null;
  changeCents: number;
  totalCents: number;
  bill: { totalCents: number; paidCents: number } | null;
  /** Os `ExternalPaymentRecord` da conta desta parada gravados na porta. */
  payments: Array<{
    id: string;
    method: PaymentMethod;
    amountCents: number;
    tenderedCents: number;
    changeCents: number;
    cashRegisterId: string | null;
  }>;
  /** A declaracao da porta da tentativa atual, relida na mesma transacao. */
  declaration: ReceiptDeclarationRef | null;
};

/**
 * A baixa que acabou de acontecer NESTA transacao (a unitaria ou a do
 * parceiro), com as referencias exatas — o que a releitura por conta so
 * reconstruiria por aproximacao.
 */
export type SettledStopInput = {
  deliveryId: string;
  paymentIds: string[];
  cashRegisterId: string | null;
  parts: ReceiptPart[];
  /** O id do journal da baixa unitaria (`idempotencyKeyId`), quando houver. */
  commandId: string | null;
};

/** A revisao anterior, como o fechamento precisa dela. */
export type ReceiptHead = {
  id: string | null;
  expectedCashCents: number | null;
  countKind: ReceiptCountKind;
  countedCashCents: number | null;
  differenceCents: number | null;
  countReason: string | null;
  cashSalesCents: number;
  changeFundCents: number | null;
  prepaidCents: number;
  electronicCents: number;
  body: ReceiptRevisionBody;
};

function stopReferences(
  stop: ClosureStopInput,
  settled: SettledStopInput | null,
): {
  paymentIds: string[];
  cashRegisterId: string | null;
  parts: ReceiptPart[];
} {
  if (settled && settled.deliveryId === stop.deliveryId) {
    return {
      paymentIds: [...settled.paymentIds],
      cashRegisterId: settled.cashRegisterId,
      parts: settled.parts.map((part) => ({ ...part })),
    };
  }
  return {
    paymentIds: stop.payments.map((payment) => payment.id),
    cashRegisterId:
      stop.payments.find((payment) => payment.cashRegisterId !== null)
        ?.cashRegisterId ?? null,
    parts: stop.payments.map((payment) => ({
      method: payment.method,
      amountCents: payment.amountCents,
      tenderedCents: payment.tenderedCents,
      changeCents: payment.changeCents,
    })),
  };
}

function distinctRegisters(stops: readonly ReceiptRevisionStop[]): string[] {
  return [
    ...new Set(
      stops
        .filter((stop) => stop.paymentIds.length > 0)
        .map((stop) => stop.cashRegisterId)
        .filter((id): id is string => id !== null),
    ),
  ].sort();
}

/**
 * STOP_CLOSURE: a corrida NUNCA recolhida fechou pelas baixas individuais. A
 * composicao sai das paradas e dos pagamentos relidos na mesma transacao; nao
 * ha contagem (NONE). O esperado e o que a especie da corrida devia ter
 * trazido de volta — vendas em especie mais o fundo —, dito, nao conferido.
 */
export function stopClosureRevision(input: {
  stops: readonly ClosureStopInput[];
  settledStop: SettledStopInput | null;
  changeFundCents: number | null;
  returnedAt: Date | null;
  resolvedPendingReason: string | null;
}): ReceiptRevisionColumns {
  let cashSalesCents = 0;
  let prepaidCents = 0;
  let alreadySettledCents = 0;
  const electronic: ReceiptRevisionBody['electronic'] = [];
  const notReceived: ReceiptRevisionBody['notReceived'] = [];
  const stops: ReceiptRevisionStop[] = [];
  for (const row of input.stops) {
    const refs = row.settledAt
      ? stopReferences(row, input.settledStop)
      : { paymentIds: [], cashRegisterId: null, parts: [] };
    let kind: StopPlanKind;
    let remainingCents = 0;
    if (row.status === 'CANCELLED') {
      kind = 'CANCELLED';
    } else if (!row.settledAt) {
      kind = 'NOT_RECEIVED';
      remainingCents = row.bill
        ? Math.max(0, row.bill.totalCents - row.bill.paidCents)
        : row.totalCents;
      notReceived.push({ deliveryId: row.deliveryId, remainingCents });
    } else if (row.paymentStatus === 'PREPAID') {
      kind = 'PREPAID';
      prepaidCents += row.bill ? row.bill.paidCents : row.totalCents;
    } else if (refs.parts.length > 0) {
      kind = refs.parts.every((part) => part.method === 'CASH')
        ? 'CASH'
        : 'ELECTRONIC';
      remainingCents = refs.parts.reduce(
        (sum, part) => sum + part.amountCents,
        0,
      );
      for (const part of refs.parts) {
        if (part.method === 'CASH') cashSalesCents += part.amountCents;
        else
          electronic.push({
            deliveryId: row.deliveryId,
            method: part.method,
            cents: part.amountCents,
            declared: false,
          });
      }
    } else {
      // Acertada sem parcela que se possa ler (caminho antigo): o valor
      // recebido fica como ja acertado, sem classificar a forma.
      kind = 'SETTLED';
      alreadySettledCents += row.amountReceivedCents ?? 0;
    }
    stops.push({
      deliveryId: row.deliveryId,
      code: row.code,
      kind,
      remainingCents,
      parts: refs.parts,
      declared: false,
      declaredTenderedCents: null,
      settled: row.settledAt !== null,
      paymentStatus: row.paymentStatus,
      receivedCents: row.amountReceivedCents,
      changeCents: row.changeCents,
      paymentIds: refs.paymentIds,
      cashRegisterId: refs.cashRegisterId,
      declaration: row.declaration ? { ...row.declaration } : null,
    });
  }
  const electronicCents = electronic.reduce((sum, e) => sum + e.cents, 0);
  const notReceivedCents = notReceived.reduce(
    (sum, item) => sum + item.remainingCents,
    0,
  );
  return {
    settlement: 'SETTLED',
    settlementPendingReason: null,
    expectedCashCents: cashSalesCents + (input.changeFundCents ?? 0),
    countKind: 'NONE',
    countedCashCents: null,
    differenceCents: null,
    countReason: null,
    cashSalesCents,
    changeFundCents: input.changeFundCents,
    prepaidCents,
    electronicCents,
    notReceivedCents,
    cashRegisterIds: distinctRegisters(stops),
    body: {
      schema: 2,
      collectedAt: null,
      returnedAt: input.returnedAt?.toISOString() ?? null,
      summaryVersion: null,
      alreadySettledCents,
      electronic,
      notReceived,
      stops,
      stopsChanged: stops
        .filter((stop) => stop.settled)
        .map((stop) => stop.deliveryId),
      resolvedPendingReason: input.resolvedPendingReason,
      closedByStopId: input.settledStop?.deliveryId ?? null,
      legacyMaterialized: false,
      supersedesLegacyReceiptId: null,
    },
  };
}

/**
 * STOP_SETTLEMENT: a corrida recolhida com acerto pendente fechou pelo caminho
 * unitario (a parada que faltava foi acertada na unidade). A CUSTODIA E A
 * CONTAGEM SAO AS DA REVISAO ANTERIOR — o contado e um fato fisico da volta do
 * entregador e nao muda porque uma parada foi acertada depois. O que muda e a
 * parada: acertada agora, com as referencias exatas, e fora da lista de nao
 * recebidas.
 */
export function stopSettlementRevision(input: {
  head: ReceiptHead;
  stops: readonly ClosureStopInput[];
  settledStop: SettledStopInput | null;
  returnedAt: Date | null;
  resolvedPendingReason: string | null;
}): ReceiptRevisionColumns {
  const rows = new Map(input.stops.map((row) => [row.deliveryId, row]));
  const stopsChanged: string[] = [];
  const stops: ReceiptRevisionStop[] = input.head.body.stops.map((previous) => {
    const row = rows.get(previous.deliveryId);
    if (!row || previous.settled || !row.settledAt) {
      return {
        ...previous,
        parts: previous.parts.map((part) => ({ ...part })),
        declaration: previous.declaration ? { ...previous.declaration } : null,
      };
    }
    stopsChanged.push(row.deliveryId);
    const refs = stopReferences(row, input.settledStop);
    return {
      ...previous,
      parts: refs.parts,
      settled: true,
      paymentStatus: row.paymentStatus,
      receivedCents: row.amountReceivedCents,
      changeCents: row.changeCents,
      paymentIds: refs.paymentIds,
      cashRegisterId: refs.cashRegisterId,
      // A parada acertada AGORA leva a declaracao relida nesta transacao.
      declaration: row.declaration ? { ...row.declaration } : null,
    };
  });
  const stillOwed = new Set(
    input.stops
      .filter((row) => row.status === 'DELIVERED' && row.settledAt === null)
      .map((row) => row.deliveryId),
  );
  const notReceived = input.head.body.notReceived.filter((item) =>
    stillOwed.has(item.deliveryId),
  );
  const carried: ReceiptCount =
    input.head.countedCashCents === null
      ? {
          countKind:
            input.head.countKind === 'NONE' ? 'NONE' : 'NOT_APPLICABLE',
          countedCashCents: null,
          differenceCents: null,
          countReason: input.head.countReason,
        }
      : {
          countKind: 'CARRIED',
          countedCashCents: input.head.countedCashCents,
          differenceCents: input.head.differenceCents,
          countReason: input.head.countReason,
        };
  const changed = stops.filter((stop) =>
    stopsChanged.includes(stop.deliveryId),
  );
  return {
    settlement: 'SETTLED',
    settlementPendingReason: null,
    expectedCashCents: input.head.expectedCashCents,
    ...carried,
    cashSalesCents: input.head.cashSalesCents,
    changeFundCents: input.head.changeFundCents,
    prepaidCents: input.head.prepaidCents,
    electronicCents: input.head.electronicCents,
    notReceivedCents: notReceived.reduce(
      (sum, item) => sum + item.remainingCents,
      0,
    ),
    cashRegisterIds: distinctRegisters(changed),
    body: {
      ...input.head.body,
      returnedAt:
        input.head.body.returnedAt ?? input.returnedAt?.toISOString() ?? null,
      electronic: input.head.body.electronic.map((entry) => ({ ...entry })),
      notReceived,
      stops,
      stopsChanged,
      resolvedPendingReason: input.resolvedPendingReason,
      closedByStopId: input.settledStop?.deliveryId ?? null,
      legacyMaterialized: false,
      // Cabeca sem linha = o recibo v1 (so JSON): esta revisao o sucede.
      supersedesLegacyReceiptId:
        input.head.id === null
          ? input.head.body.supersedesLegacyReceiptId
          : null,
    },
  };
}

// ---------------------------------------------------------------------------
// A CORRECAO DA CONTAGEM (Entregas V3 6.5, FIN03)
// ---------------------------------------------------------------------------

/**
 * POR QUE A CORRECAO E RECUSADA (409), depois da versao da corrida (If-Match,
 * conferida por quem chama). Os codigos sao os do projeto (secao 6); a
 * ordem aqui poe primeiro o que nenhuma tela nova resolve:
 *
 * - `DELIVERY_RUN_NOT_COLLECTED`: nao ha contagem registrada para corrigir
 *   (corrida nao recolhida, fechada pelas baixas, ou nada em especie).
 * - `DELIVERY_RUN_RECEIPT_REVISION_CONFLICT`: a revisao que o operador viu
 *   (`baseReceiptId`) nao e mais a cabeca — outro acerto, fechamento ou
 *   correcao entrou no meio. Corrigir por cima de uma revisao nao vista
 *   desfaria um fato sem ve-lo.
 * - `DELIVERY_RUN_COUNT_NO_CHANGE`: o valor e o mesmo da contagem atual. Uma
 *   revisao que nao muda nada seria so ruido na linha do tempo.
 */
export type CountCorrectionRefusal =
  | 'DELIVERY_RUN_RECEIPT_REVISION_CONFLICT'
  | 'DELIVERY_RUN_NOT_COLLECTED'
  | 'DELIVERY_RUN_COUNT_NO_CHANGE';

export function countCorrectionRefusal(input: {
  /** A cabeca lida SOB A TRAVA da corrida (tabela, ou o v1 do legado). */
  head: ReceiptHead | null;
  /** O id que a tela mostra como recibo atual (a revisao, ou o recibo v1). */
  headReceiptId: string | null;
  baseReceiptId: string;
  countedCashCents: number;
}): CountCorrectionRefusal | null {
  if (!input.head || input.head.countedCashCents === null) {
    return 'DELIVERY_RUN_NOT_COLLECTED';
  }
  if (input.headReceiptId !== input.baseReceiptId) {
    return 'DELIVERY_RUN_RECEIPT_REVISION_CONFLICT';
  }
  if (input.countedCashCents === input.head.countedCashCents) {
    return 'DELIVERY_RUN_COUNT_NO_CHANGE';
  }
  return null;
}

/**
 * COUNT_CORRECTION: a contagem registrada estava errada (a nota de 5 estava
 * na mochila, o contador errou uma pilha). A correcao e um FATO NOVO, nunca
 * uma reescrita: a revisao anterior fica como foi gravada e esta a sucede.
 *
 * - A COMPOSICAO e a da cabeca, copiada: vendas em especie, fundo, pre-pago,
 *   eletronico, paradas e referencias. Nada de dinheiro se move — nenhum
 *   pagamento, conta, parada, caixa, `settledAt` ou `closedAt` e tocado por
 *   quem chama, e por isso a revisao nao cita caixa nenhum.
 * - A CONTAGEM e a nova (`CORRECTED`), com a diferenca contra o esperado DA
 *   CABECA — registrada, nunca ajustada — e o motivo, obrigatorio.
 * - O ACERTO e o da corrida agora (`settlement`/`settlementPendingReason` da
 *   linha travada): corrigir nao acerta nem reabre nada.
 */
export function countCorrectionRevision(input: {
  head: ReceiptHead;
  countedCashCents: number;
  reason: string;
  settlement: 'SETTLED' | 'PENDING';
  settlementPendingReason: string | null;
}): ReceiptRevisionColumns {
  const { head } = input;
  if (head.expectedCashCents === null) {
    // Contagem sem esperado nao existe (CHECK da tabela): uma cabeca assim e
    // corrupcao, e a correcao falha fechada em vez de medir contra o nada.
    throw new Error(
      'Recibo da corrida sem esperado: a contagem nao pode ser corrigida',
    );
  }
  const countReason = input.reason.trim();
  return {
    settlement: input.settlement,
    settlementPendingReason: input.settlementPendingReason,
    expectedCashCents: head.expectedCashCents,
    countKind: 'CORRECTED',
    countedCashCents: input.countedCashCents,
    differenceCents: input.countedCashCents - head.expectedCashCents,
    countReason,
    cashSalesCents: head.cashSalesCents,
    changeFundCents: head.changeFundCents,
    prepaidCents: head.prepaidCents,
    electronicCents: head.electronicCents,
    notReceivedCents: head.body.notReceived.reduce(
      (sum, item) => sum + item.remainingCents,
      0,
    ),
    cashRegisterIds: [],
    body: {
      ...head.body,
      electronic: head.body.electronic.map((entry) => ({ ...entry })),
      notReceived: head.body.notReceived.map((entry) => ({ ...entry })),
      stops: head.body.stops.map((stop) => ({
        ...stop,
        parts: stop.parts.map((part) => ({ ...part })),
        paymentIds: [...stop.paymentIds],
        declaration: stop.declaration ? { ...stop.declaration } : null,
      })),
      stopsChanged: [],
      resolvedPendingReason: null,
      closedByStopId: null,
      legacyMaterialized: false,
      // Cabeca sem linha = o recibo v1 (so JSON): esta revisao o sucede.
      supersedesLegacyReceiptId:
        head.id === null ? head.body.supersedesLegacyReceiptId : null,
    },
  };
}

/** A resposta de `POST /delivery/runs/:runId/receipt/corrections`. */
export type CountCorrectionResult = {
  ok: true;
  runId: string;
  receiptId: string;
  seq: number;
  supersedesId: string | null;
  expectedCashCents: number;
  countedCashCents: number;
  differenceCents: number;
};

/**
 * A RESPOSTA DA CORRECAO, DA REVISAO DELA (a resposta perdida depois do
 * commit). Tudo o que ela diz esta na linha: ids e numeros, nunca o motivo
 * (texto livre fica no recibo, para quem pode le-lo). `null` quando a linha
 * nao e uma correcao.
 */
export function countCorrectionResultFromRevision(revision: {
  id: string;
  runId: string;
  seq: number;
  kind: string;
  supersedesId: string | null;
  expectedCashCents: number | null;
  countedCashCents: number | null;
  differenceCents: number | null;
}): CountCorrectionResult | null {
  if (
    revision.kind !== 'COUNT_CORRECTION' ||
    revision.expectedCashCents === null ||
    revision.countedCashCents === null ||
    revision.differenceCents === null
  ) {
    return null;
  }
  return {
    ok: true,
    runId: revision.runId,
    receiptId: revision.id,
    seq: revision.seq,
    supersedesId: revision.supersedesId,
    expectedCashCents: revision.expectedCashCents,
    countedCashCents: revision.countedCashCents,
    differenceCents: revision.differenceCents,
  };
}

/**
 * A REVISAO ANTERIOR DE UMA CORRIDA RECOLHIDA ANTES DESTA TABELA (P2): o
 * recibo v1 (`collectionSummary`, schema 1) lido como cabeca, sem backfill.
 * Contado e esperado ambos zero sem motivo e o v1 de "nada em especie".
 */
export function headFromLegacySummary(
  value: Prisma.JsonValue | null,
): ReceiptHead | null {
  if (!isRecord(value) || value.schema !== 1) return null;
  const expected = value.expectedCashCents;
  const received = value.receivedCashCents;
  if (typeof expected !== 'number' || typeof received !== 'number') {
    return null;
  }
  const note = stringOrNull(value.note);
  const nothingInCash = expected === 0 && received === 0;
  const electronic = Array.isArray(value.electronic)
    ? only(value.electronic, isElectronicEntry)
    : [];
  const stops: ReceiptRevisionStop[] = Array.isArray(value.stops)
    ? only(value.stops, isLegacyStop).map((stop) => ({
        deliveryId: stop.deliveryId,
        code: stop.code,
        kind: stop.kind,
        remainingCents: stop.remainingCents,
        parts: Array.isArray(stop.parts) ? only(stop.parts, isPart) : [],
        declared: stop.declared === true,
        declaredTenderedCents:
          typeof stop.declaredTenderedCents === 'number'
            ? stop.declaredTenderedCents
            : null,
        settled: stop.settled,
        paymentStatus: stop.paymentStatus,
        receivedCents:
          typeof stop.receivedCents === 'number' ? stop.receivedCents : null,
        changeCents:
          typeof stop.changeCents === 'number' ? stop.changeCents : 0,
        paymentIds: typeof stop.paymentId === 'string' ? [stop.paymentId] : [],
        cashRegisterId: null,
        declaration: null,
      }))
    : [];
  const changeFundCents = numberOr(value.changeFundCents, 0);
  return {
    id: null,
    expectedCashCents: expected,
    countKind: nothingInCash ? 'NOT_APPLICABLE' : 'CARRIED',
    countedCashCents: nothingInCash ? null : received,
    differenceCents: nothingInCash
      ? null
      : numberOr(value.differenceCents, received - expected),
    countReason: note,
    cashSalesCents: numberOr(value.cashSalesCents, 0),
    changeFundCents,
    prepaidCents: numberOr(value.prepaidCents, 0),
    electronicCents: electronic.reduce((sum, e) => sum + e.cents, 0),
    body: {
      schema: 2,
      collectedAt: stringOrNull(value.collectedAt),
      returnedAt: stringOrNull(value.returnedAt),
      summaryVersion: stringOrNull(value.summaryVersion),
      alreadySettledCents: numberOr(value.alreadySettledCents, 0),
      electronic,
      notReceived: Array.isArray(value.notReceived)
        ? only(value.notReceived, isNotReceivedEntry)
        : [],
      stops,
      stopsChanged: [],
      resolvedPendingReason: null,
      closedByStopId: null,
      legacyMaterialized: value.legacyMaterialized === true,
      supersedesLegacyReceiptId: stringOrNull(value.receiptId),
    },
  };
}

// ---------------------------------------------------------------------------
// A LEITURA DO RECIBO (Entregas V3 6.2)
//
// O que segue e a metade de LEITURA da custodia: a revisao como a tela a le
// (da tabela, ou do JSON v1 pelo adaptador P2), a custodia de uma revisao e o
// estado financeiro da corrida. Continua sem banco e — de proposito — sem
// `courier-pay`: a remuneracao do entregador mora em
// `delivery-run-remuneration.ts` e so se encontra com a custodia na projecao,
// como bloco IRMAO, nunca somada nem subtraida dela (FIN07). Um contrato
// (`delivery-run-receipt-projection.spec.ts`) le os imports deste arquivo.
// ---------------------------------------------------------------------------

/**
 * O CODIGO CURTO de um id (corrida ou recibo): os seis ultimos caracteres
 * alfanumericos, em maiusculas — a mesma regra de `runCodeOf` na doca. Sai do
 * servidor para a doca, o caixa e o portal pararem de derivar cada um o seu.
 */
export function shortCodeOf(id: string): string {
  return id
    .replace(/[^A-Za-z0-9]/g, '')
    .slice(-6)
    .toUpperCase();
}

/**
 * UMA REVISAO PRONTA PARA A LEITURA, venha ela da tabela ou do JSON v1.
 *
 * `seq` e o da tabela; o adaptador do legado (P2) nao inventa numero — nulo.
 * `partial` diz que a composicao nao existe mais: os recolhimentos anteriores
 * guardados no v1 (`previousCollections`) so tem o cabecalho (esperado,
 * contado, diferenca, motivo). Nesse caso as categorias que o cabecalho nao
 * tem sao NULAS, e nao zero: zero afirmaria "nada em especie", nulo diz "nao
 * se sabe mais".
 */
export type ReceiptRevisionRecord = {
  id: string;
  seq: number | null;
  kind: ReceiptRevisionKind;
  supersedesId: string | null;
  commandId: string | null;
  actorId: string | null;
  /** Quando a revisao foi escrita. Nulo so no legado, quando o v1 nao diz. */
  at: string | null;
  settlement: 'SETTLED' | 'PENDING';
  settlementPendingReason: string | null;
  expectedCashCents: number | null;
  countKind: ReceiptCountKind;
  countedCashCents: number | null;
  differenceCents: number | null;
  countReason: string | null;
  cashSalesCents: number | null;
  changeFundCents: number | null;
  prepaidCents: number | null;
  electronicCents: number | null;
  notReceivedCents: number | null;
  cashRegisterIds: string[];
  body: ReceiptRevisionBody | null;
  partial: boolean;
  legacy: boolean;
};

/** A linha da tabela como a leitura a pede (todas as colunas menos escopo). */
export type StoredReceiptRevisionRow = {
  id: string;
  seq: number;
  kind: string;
  supersedesId: string | null;
  commandId: string | null;
  actorId: string | null;
  createdAt: Date;
  settlement: string;
  settlementPendingReason: string | null;
  expectedCashCents: number | null;
  countKind: string;
  countedCashCents: number | null;
  differenceCents: number | null;
  countReason: string | null;
  cashSalesCents: number;
  changeFundCents: number | null;
  prepaidCents: number;
  electronicCents: number;
  notReceivedCents: number;
  cashRegisterIds: string[];
  body: Prisma.JsonValue;
};

/**
 * A linha da tabela vira revisao de leitura. O banco garante `kind`,
 * `countKind` e `settlement` por CHECK; um valor fora deles e corrupcao, e a
 * leitura falha fechada em vez de mostrar um recibo que ninguem escreveu.
 */
export function receiptRecordFromRow(
  row: StoredReceiptRevisionRow,
): ReceiptRevisionRecord {
  const body = readRevisionBody(row.body);
  return {
    id: row.id,
    seq: row.seq,
    kind: knownRevisionKind(row.kind),
    supersedesId: row.supersedesId,
    commandId: row.commandId,
    actorId: row.actorId,
    at: row.createdAt.toISOString(),
    settlement: knownSettlement(row.settlement),
    settlementPendingReason: row.settlementPendingReason,
    expectedCashCents: row.expectedCashCents,
    countKind: knownCountKind(row.countKind),
    countedCashCents: row.countedCashCents,
    differenceCents: row.differenceCents,
    countReason: row.countReason,
    cashSalesCents: row.cashSalesCents,
    changeFundCents: row.changeFundCents,
    prepaidCents: row.prepaidCents,
    electronicCents: row.electronicCents,
    notReceivedCents: row.notReceivedCents,
    cashRegisterIds: [...row.cashRegisterIds],
    body,
    partial: body === null,
    legacy: false,
  };
}

/**
 * O ADAPTADOR DO LEGADO (P2, sem backfill): o recibo v1 (`collectionSummary`,
 * schema 1) lido como revisoes, do mais antigo ao mais recente.
 *
 * - Cada recolhimento anterior guardado em `previousCollections` vira uma
 *   revisao `partial: true` — o v1 so guardou o cabecalho dele.
 * - O proprio JSON vira a ultima, com a composicao inteira.
 *
 * O que o v1 NAO diz fica nulo: a hora dos recolhimentos do meio (o v1 so
 * guarda a primeira, first-write-wins) e quem os fez. A hora do ultimo, quando
 * ele fechou a corrida, e `closedAt` — o mesmo instante que o recolhimento
 * carimbou. O rotulo da contagem e o que os numeros permitem afirmar: sem nada
 * em especie, `NOT_APPLICABLE`; o mesmo contado e motivo do anterior,
 * `CARRIED`; contado igual ao esperado sem motivo, `CONFIRMED_EXPECTED`; o
 * resto, `COUNTED`.
 */
export function legacyRevisionsFromSummary(
  value: Prisma.JsonValue | null,
  context: { closedAt: Date | null } = { closedAt: null },
): ReceiptRevisionRecord[] {
  const head = headFromLegacySummary(value);
  if (!head || !isRecord(value)) return [];
  const receiptId = stringOrNull(value.receiptId);
  if (!receiptId) return [];
  const changeFundCents = head.changeFundCents;
  const previous = Array.isArray(value.previousCollections)
    ? only(value.previousCollections, isLegacyPreviousCollection)
    : [];
  const records: ReceiptRevisionRecord[] = [];
  let prior: {
    countedCashCents: number | null;
    countReason: string | null;
  } | null = null;
  const countOf = (
    expected: number,
    received: number,
    difference: number,
    note: string | null,
  ): ReceiptCount => {
    if (expected === 0 && received === 0) {
      return {
        countKind: 'NOT_APPLICABLE',
        countedCashCents: null,
        differenceCents: null,
        countReason: note,
      };
    }
    const countKind: ReceiptCountKind =
      prior !== null &&
      prior.countedCashCents === received &&
      prior.countReason === note
        ? 'CARRIED'
        : received === expected && !note
          ? 'CONFIRMED_EXPECTED'
          : 'COUNTED';
    return {
      countKind,
      countedCashCents: received,
      differenceCents: difference,
      countReason: note,
    };
  };
  const collectedAt = stringOrNull(value.collectedAt);
  const collectedBy = stringOrNull(value.collectedBy);
  for (const [index, entry] of previous.entries()) {
    const note = entry.note?.trim() || null;
    const count = countOf(
      entry.expectedCashCents,
      entry.receivedCashCents,
      entry.differenceCents,
      note,
    );
    records.push({
      id: entry.receiptId,
      seq: null,
      kind: index === 0 ? 'COLLECT' : 'SETTLEMENT',
      supersedesId: records.at(-1)?.id ?? null,
      commandId: entry.receiptId,
      actorId: index === 0 ? collectedBy : null,
      at: index === 0 ? collectedAt : null,
      // So ficou para tras quem ficou PENDENTE: o acerto veio depois.
      settlement: 'PENDING',
      settlementPendingReason: entry.settlementPendingReason ?? null,
      expectedCashCents: entry.expectedCashCents,
      ...count,
      cashSalesCents: null,
      changeFundCents,
      prepaidCents: null,
      electronicCents: null,
      notReceivedCents: null,
      cashRegisterIds: [],
      body: null,
      partial: true,
      legacy: true,
    });
    prior = {
      countedCashCents: count.countedCashCents,
      countReason: count.countReason,
    };
  }
  const note = head.countReason?.trim() || null;
  const count = countOf(
    head.expectedCashCents ?? 0,
    head.countedCashCents ?? 0,
    head.differenceCents ?? 0,
    note,
  );
  const settlement: 'SETTLED' | 'PENDING' =
    value.settlement === 'SETTLED' ? 'SETTLED' : 'PENDING';
  const notReceivedCents = head.body.notReceived.reduce(
    (sum, item) => sum + item.remainingCents,
    0,
  );
  records.push({
    id: receiptId,
    seq: null,
    kind: previous.length === 0 ? 'COLLECT' : 'SETTLEMENT',
    supersedesId: records.at(-1)?.id ?? null,
    commandId: receiptId,
    actorId: previous.length === 0 ? collectedBy : null,
    at:
      previous.length === 0
        ? collectedAt
        : settlement === 'SETTLED'
          ? (context.closedAt?.toISOString() ?? null)
          : null,
    settlement,
    settlementPendingReason: stringOrNull(value.settlementPendingReason),
    expectedCashCents: head.expectedCashCents,
    ...count,
    cashSalesCents: head.cashSalesCents,
    changeFundCents,
    prepaidCents: head.prepaidCents,
    electronicCents: head.electronicCents,
    notReceivedCents,
    cashRegisterIds: [],
    body: { ...head.body, supersedesLegacyReceiptId: null },
    partial: false,
    legacy: true,
  });
  return records;
}

/**
 * AS REVISOES DA CORRIDA, NA ORDEM EM QUE ACONTECERAM: as da tabela e, antes
 * delas, as do recibo v1 que a primeira revisao sucede.
 *
 * - Sem linha na tabela: a corrida recolhida antes dela e lida inteira pelo
 *   adaptador (P2).
 * - Com linha: a primeira revisao diz qual recibo v1 ela sucede
 *   (`supersedesLegacyReceiptId`). O JSON e lido so ATE esse recibo: um
 *   recolhimento depois da tabela tambem reescreve o v1 (espelho, P1), e a
 *   cabeca do JSON passa a ser a propria revisao — que ja esta na tabela.
 */
export function receiptRevisionsOf(input: {
  rows: readonly StoredReceiptRevisionRow[];
  legacySummary: Prisma.JsonValue | null;
  collectedAt: Date | null;
  closedAt: Date | null;
}): ReceiptRevisionRecord[] {
  const table = [...input.rows]
    .sort((left, right) => left.seq - right.seq)
    .map(receiptRecordFromRow);
  if (!input.collectedAt) return table;
  const legacy = legacyRevisionsFromSummary(input.legacySummary, {
    closedAt: input.closedAt,
  });
  if (table.length === 0) return legacy;
  const supersedes = table[0].body?.supersedesLegacyReceiptId ?? null;
  if (!supersedes) return table;
  const index = legacy.findIndex((record) => record.id === supersedes);
  if (index < 0) return table;
  return [...legacy.slice(0, index + 1), ...table];
}

/** A CONTAGEM como a tela a le. `reason` e da equipe; o portal so ve `hasReason`. */
export type ReceiptCountView = {
  kind: ReceiptCountKind;
  countedCashCents: number | null;
  differenceCents: number | null;
  reason: string | null;
  hasReason: boolean;
  /** A revisao em que ESTE contado foi feito (o `CARRIED` aponta para tras). */
  fromSeq: number | null;
  fromReceiptId: string | null;
};

/**
 * A CUSTODIA DE UMA REVISAO: a especie que devia voltar, de onde ela vem
 * (vendas em especie e fundo) e o que foi contado. Nao ha total geral aqui —
 * pre-pago, eletronico e nao recebido sao outras categorias — e nao ha
 * remuneracao: essa e um bloco irmao da projecao.
 */
export type ReceiptCustody = {
  expectedCashCents: number | null;
  cashSalesCents: number | null;
  changeFundCents: number | null;
  /**
   * O fundo que voltou, pela regra unica (`changeFundReturnedCents`). Nulo
   * quando nao houve contagem (nada em especie, fechada sem recolhimento) ou
   * quando a loja nao registrou fundo — nulo nao e zero.
   */
  changeFundReturnedCents: number | null;
  /** Nulo so antes do recolhimento (o resumo ao vivo). */
  count: ReceiptCountView | null;
};

/**
 * A custodia de uma revisao. `origin` e a revisao em que o contado foi feito
 * (ver `countOriginsOf`); sem ela, a propria.
 */
export function custodyOf(
  revision: Pick<
    ReceiptRevisionRecord,
    | 'id'
    | 'seq'
    | 'expectedCashCents'
    | 'countKind'
    | 'countedCashCents'
    | 'differenceCents'
    | 'countReason'
    | 'cashSalesCents'
    | 'changeFundCents'
  >,
  origin?: { seq: number | null; receiptId: string } | null,
): ReceiptCustody {
  const counted = revision.countedCashCents;
  const reason = revision.countReason?.trim() || null;
  const from =
    origin === undefined
      ? counted === null
        ? null
        : { seq: revision.seq, receiptId: revision.id }
      : origin;
  return {
    expectedCashCents: revision.expectedCashCents,
    cashSalesCents: revision.cashSalesCents,
    changeFundCents: revision.changeFundCents,
    changeFundReturnedCents:
      counted !== null &&
      revision.cashSalesCents !== null &&
      revision.changeFundCents !== null
        ? changeFundReturnedCents({
            countedCashCents: counted,
            cashSalesCents: revision.cashSalesCents,
            changeFundCents: revision.changeFundCents,
          })
        : null,
    count: {
      kind: revision.countKind,
      countedCashCents: counted,
      differenceCents: revision.differenceCents,
      reason,
      hasReason: reason !== null,
      fromSeq: from?.seq ?? null,
      fromReceiptId: from?.receiptId ?? null,
    },
  };
}

/**
 * DE ONDE VEM O CONTADO DE CADA REVISAO. `CARRIED` aponta para a revisao que
 * contou; uma contagem nova (`COUNTED`, `CONFIRMED_EXPECTED`, `CORRECTED`)
 * aponta para si; sem contagem (`NOT_APPLICABLE`, `NONE`), para nada.
 */
export function countOriginsOf(
  revisions: readonly Pick<ReceiptRevisionRecord, 'id' | 'seq' | 'countKind'>[],
): Array<{ seq: number | null; receiptId: string } | null> {
  const origins: Array<{ seq: number | null; receiptId: string } | null> = [];
  let last: { seq: number | null; receiptId: string } | null = null;
  for (const revision of revisions) {
    switch (revision.countKind) {
      case 'CARRIED':
        break;
      case 'NOT_APPLICABLE':
      case 'NONE':
        last = null;
        break;
      default:
        last = { seq: revision.seq, receiptId: revision.id };
    }
    origins.push(last);
  }
  return origins;
}

/**
 * O ESTADO FINANCEIRO DA CORRIDA (projeto do incremento 6, secao 7). Os sete,
 * e so eles. Funcao pura da linha da corrida e das revisoes.
 *
 * - `NOT_COLLECTED`: nem recolhida nem fechada.
 * - `PENDING_REGISTER_CLOSED` (FIN05): recolhida, nao fechada, caixa fechado.
 *   NUNCA "acertada": nenhum pagamento foi gravado.
 * - `PENDING_NOT_RECEIVED`: parada declarada nao recebida.
 * - `PENDING_OTHER`: qualquer outro motivo (os do incremento 4 entram aqui).
 * - `CLOSED_BY_STOP_SETTLEMENT`: fechada, nunca recolhida — baixas
 *   individuais, sem contagem da corrida.
 * - `SETTLED_NOTHING_TO_RECEIVE` (FIN04): fechada, toda parada pre-paga, paga
 *   no aplicativo ou cancelada, nenhum pagamento — nada a receber na porta.
 *   Nao e "contado R$ 0,00".
 * - `SETTLED`: fechada, com pagamento ou acerto anterior.
 *
 * A duvida vai para `SETTLED`, o valor antigo: so se afirma "nada a receber"
 * com a composicao inteira na mao (nenhuma revisao parcial).
 */
export const RUN_FINANCIAL_STATES = [
  'NOT_COLLECTED',
  'PENDING_REGISTER_CLOSED',
  'PENDING_NOT_RECEIVED',
  'PENDING_OTHER',
  'SETTLED',
  'SETTLED_NOTHING_TO_RECEIVE',
  'CLOSED_BY_STOP_SETTLEMENT',
] as const;
export type RunFinancialState = (typeof RUN_FINANCIAL_STATES)[number];

export function financialStateOf(
  head: {
    collectedAt: Date | string | null;
    closedAt: Date | string | null;
    settlementPendingReason: string | null;
  },
  revisions: readonly Pick<
    ReceiptRevisionRecord,
    | 'partial'
    | 'body'
    | 'cashSalesCents'
    | 'electronicCents'
    | 'notReceivedCents'
    | 'cashRegisterIds'
  >[],
): RunFinancialState {
  if (!head.closedAt) {
    if (!head.collectedAt) return 'NOT_COLLECTED';
    switch (head.settlementPendingReason) {
      case 'CASH_REGISTER_CLOSED':
        return 'PENDING_REGISTER_CLOSED';
      case 'STOP_NOT_RECEIVED':
        return 'PENDING_NOT_RECEIVED';
      default:
        return 'PENDING_OTHER';
    }
  }
  if (!head.collectedAt) return 'CLOSED_BY_STOP_SETTLEMENT';
  return nothingToReceive(revisions) ? 'SETTLED_NOTHING_TO_RECEIVE' : 'SETTLED';
}

function nothingToReceive(
  revisions: Parameters<typeof financialStateOf>[1],
): boolean {
  if (revisions.length === 0) return false;
  for (const revision of revisions) {
    if (revision.partial || revision.body === null) return false;
    if (
      revision.cashSalesCents !== 0 ||
      revision.electronicCents !== 0 ||
      revision.notReceivedCents !== 0 ||
      revision.cashRegisterIds.length > 0 ||
      revision.body.alreadySettledCents !== 0
    ) {
      return false;
    }
    for (const stop of revision.body.stops) {
      if (stop.paymentIds.length > 0) return false;
      if (stop.kind !== 'PREPAID' && stop.kind !== 'CANCELLED') return false;
    }
  }
  return true;
}

function knownRevisionKind(value: string): ReceiptRevisionKind {
  const known = RECEIPT_REVISION_KINDS.find((kind) => kind === value);
  if (!known) {
    throw new Error(`kind desconhecido no recibo da corrida: ${value}`);
  }
  return known;
}

function knownCountKind(value: string): ReceiptCountKind {
  const known = RECEIPT_COUNT_KINDS.find((kind) => kind === value);
  if (!known) {
    throw new Error(`countKind desconhecido no recibo da corrida: ${value}`);
  }
  return known;
}

function knownSettlement(value: string): 'SETTLED' | 'PENDING' {
  if (value === 'SETTLED' || value === 'PENDING') return value;
  throw new Error(`settlement desconhecido no recibo da corrida: ${value}`);
}

type LegacyPreviousCollection = {
  receiptId: string;
  expectedCashCents: number;
  receivedCashCents: number;
  differenceCents: number;
  note?: string | null;
  settlementPendingReason?: string | null;
};

function isLegacyPreviousCollection(
  value: unknown,
): value is LegacyPreviousCollection {
  return (
    isRecord(value) &&
    typeof value.receiptId === 'string' &&
    typeof value.expectedCashCents === 'number' &&
    typeof value.receivedCashCents === 'number' &&
    typeof value.differenceCents === 'number' &&
    (value.note === null ||
      value.note === undefined ||
      typeof value.note === 'string') &&
    (value.settlementPendingReason === null ||
      value.settlementPendingReason === undefined ||
      typeof value.settlementPendingReason === 'string')
  );
}

// ---------------------------------------------------------------------------
// Apoio: leitura defensiva do JSON gravado
// ---------------------------------------------------------------------------

type JsonRecord = { [key: string]: Prisma.JsonValue | undefined };

/** O que passa no guarda, tipado — sem depender da sobrecarga de `filter`. */
function only<T>(
  values: readonly unknown[],
  guard: (value: unknown) => value is T,
): T[] {
  const kept: T[] = [];
  for (const value of values) {
    if (guard(value)) kept.push(value);
  }
  return kept;
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

const PAYMENT_METHODS: readonly string[] = Object.values(PaymentMethod);

function isPaymentMethod(value: unknown): value is PaymentMethod {
  return typeof value === 'string' && PAYMENT_METHODS.includes(value);
}

function isPart(value: unknown): value is ReceiptPart {
  return (
    isRecord(value) &&
    isPaymentMethod(value.method) &&
    typeof value.amountCents === 'number' &&
    typeof value.tenderedCents === 'number' &&
    typeof value.changeCents === 'number'
  );
}

function isElectronicEntry(
  value: unknown,
): value is ReceiptRevisionBody['electronic'][number] {
  return (
    isRecord(value) &&
    typeof value.deliveryId === 'string' &&
    isPaymentMethod(value.method) &&
    typeof value.cents === 'number' &&
    typeof value.declared === 'boolean'
  );
}

function isNotReceivedEntry(
  value: unknown,
): value is ReceiptRevisionBody['notReceived'][number] {
  return (
    isRecord(value) &&
    typeof value.deliveryId === 'string' &&
    typeof value.remainingCents === 'number'
  );
}

function declarationRefFrom(value: unknown): ReceiptDeclarationRef | null {
  return isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.revision === 'number' &&
    Number.isInteger(value.revision) &&
    value.revision >= 1
    ? { id: value.id, revision: value.revision }
    : null;
}

function isRevisionStop(value: unknown): value is ReceiptRevisionStop {
  return (
    isRecord(value) &&
    typeof value.deliveryId === 'string' &&
    typeof value.code === 'string' &&
    typeof value.kind === 'string' &&
    typeof value.remainingCents === 'number' &&
    Array.isArray(value.parts) &&
    value.parts.every(isPart) &&
    typeof value.settled === 'boolean' &&
    typeof value.paymentStatus === 'string' &&
    (value.receivedCents === null || typeof value.receivedCents === 'number') &&
    typeof value.changeCents === 'number' &&
    Array.isArray(value.paymentIds) &&
    value.paymentIds.every((id) => typeof id === 'string')
  );
}

type LegacyStop = {
  deliveryId: string;
  code: string;
  kind: StopPlanKind;
  remainingCents: number;
  parts?: unknown;
  declared?: unknown;
  declaredTenderedCents?: unknown;
  settled: boolean;
  paymentStatus: string;
  receivedCents?: unknown;
  changeCents?: unknown;
  paymentId?: unknown;
};

function isLegacyStop(value: unknown): value is LegacyStop {
  return (
    isRecord(value) &&
    typeof value.deliveryId === 'string' &&
    typeof value.code === 'string' &&
    typeof value.kind === 'string' &&
    typeof value.remainingCents === 'number' &&
    typeof value.settled === 'boolean' &&
    typeof value.paymentStatus === 'string'
  );
}
