import type {
  ReceiptActor,
  ReceiptCustody,
  RunFinancialState,
  RunHistoryItem,
  RunReceiptProjection,
} from "./run-receipt-api";

/**
 * O RECIBO DA CORRIDA EM LINHAS — mapeamento PURO (Entregas V3 6.3).
 *
 * Recebe a projecao canonica do servidor (6.2) e devolve o que a tela desenha:
 * secoes, linhas, rotulos (chave do catalogo `runReceipt` + parametros) e
 * valores. SEM ARITMETICA DE DINHEIRO: todo numero que sai daqui e um campo
 * que o servidor mandou, copiado. Esperado, contado, diferenca, fundo
 * devolvido, remuneracao — nenhum e somado, subtraido ou comparado com outro
 * aqui (contrato em `lib/recibo-da-corrida.test.mjs`). O que o servidor nao
 * mandou vira FRASE ("nada em especie", "sem contagem da corrida"), nunca um
 * zero inventado.
 *
 * TRES REGRAS DE TEXTO que moram aqui porque a tela inteira passa por elas:
 * - FIN04: "Contado R$ 0,00" nao existe. Sem especie, a linha diz "nada em
 *   especie para contar"; com contagem zero, "nenhum dinheiro em especie".
 * - FIN05: corrida pendente nunca e "acertada"/"paga": o estado vem de
 *   `state.financial`, e os rotulos dos pendentes dizem "acerto pendente".
 * - FIN07: a remuneracao e um bloco IRMAO, "calculada · nao descontada do
 *   dinheiro da loja", e nenhum rotulo dela diz que foi paga.
 */

export type ReceiptParam =
  | string
  | number
  | { money: number }
  | { time: string }
  | { text: ReceiptText };

export type ReceiptText =
  | { key: string; params?: Record<string, ReceiptParam> }
  | { raw: string };

export type ReceiptValue =
  | { kind: "money"; cents: number }
  | { kind: "time"; at: string }
  | { kind: "text"; text: ReceiptText };

export type ReceiptTone = "danger" | "warning" | "muted";

export type ReceiptRow = {
  id: string;
  label: ReceiptText;
  value: ReceiptValue;
  note?: ReceiptText | null;
  tone?: ReceiptTone | null;
};

export type ReceiptSectionId =
  | "times"
  | "cash"
  | "electronic"
  | "prepaid"
  | "pending"
  | "stops"
  | "ledger";

export type ReceiptSection = {
  id: ReceiptSectionId;
  title: ReceiptText;
  rows: ReceiptRow[];
};

export type ReceiptRevisionEntry = {
  id: string;
  badge: ReceiptText;
  kind: ReceiptText;
  at: string | null;
  actor: ReceiptText | null;
  settlement: ReceiptText;
  pending: boolean;
  facts: ReceiptRow[];
  current: boolean;
};

export type ReceiptStateTone = "pending" | "settled" | "neutral";

export type RunReceiptModel = {
  header: {
    runCode: ReceiptText;
    receiptCode: ReceiptText | null;
    courierName: string;
    state: RunFinancialState;
    stateText: ReceiptText;
    tone: ReceiptStateTone;
    revision: ReceiptText | null;
    operator: ReceiptText | null;
    legacy: ReceiptText | null;
  };
  sections: ReceiptSection[];
  revisions: ReceiptRevisionEntry[];
  remuneration: {
    title: ReceiptText;
    tag: ReceiptText;
    rows: ReceiptRow[];
  };
};

const k = (
  key: string,
  params?: Record<string, ReceiptParam>,
): ReceiptText => (params ? { key: `runReceipt.${key}`, params } : { key: `runReceipt.${key}` });
const money = (cents: number): ReceiptValue => ({ kind: "money", cents });
const text = (value: ReceiptText): ReceiptValue => ({ kind: "text", text: value });

/** Os estados em que o dinheiro ainda espera o caixa (FIN05). */
export function isPendingState(state: RunFinancialState): boolean {
  return (
    state === "PENDING_REGISTER_CLOSED" ||
    state === "PENDING_NOT_RECEIVED" ||
    state === "PENDING_OTHER"
  );
}

export function stateToneOf(state: RunFinancialState): ReceiptStateTone {
  if (isPendingState(state)) return "pending";
  if (state === "SETTLED" || state === "SETTLED_NOTHING_TO_RECEIVE") {
    return "settled";
  }
  return "neutral";
}

const KNOWN_REASONS = new Set(["CASH_REGISTER_CLOSED", "STOP_NOT_RECEIVED"]);

/** O motivo da pendencia pelo catalogo; o codigo desconhecido aparece cru. */
function reasonText(reason: string): ReceiptText {
  return KNOWN_REASONS.has(reason)
    ? k(`reason.${reason}`)
    : k("reason.other", { code: reason });
}

export function pendingReasonText(reason: string | null): ReceiptText | null {
  return reason ? reasonText(reason) : null;
}

const REMUNERATION_REASONS = new Set([
  "PAY_MODEL_UNSET",
  "MISSING_FIXED_AMOUNT",
  "MISSING_PER_KM_AMOUNT",
  "MISSING_ZONE_AMOUNTS",
  "MISSING_PERCENT",
  "DISTANCE_NOT_MEASURED",
  "BRANCH_ZONES_MISSING",
  "ZONE_WITHOUT_AMOUNT",
  "DELIVERY_WITHOUT_FEE",
  "NOT_DELIVERED",
]);

function remunerationReasonText(code: string): ReceiptText {
  return REMUNERATION_REASONS.has(code)
    ? k(`remuneration.reasonCode.${code}`)
    : k("remuneration.reasonCode.other", { code });
}

const KNOWN_METHODS = new Set([
  "CASH",
  "CREDIT_MACHINE",
  "DEBIT_MACHINE",
  "PIX_EXTERNAL",
  "PIX_ONLINE",
  "CARD_ONLINE",
  "CARD_TERMINAL_CREDIT",
  "CARD_TERMINAL_DEBIT",
  "CHANNEL_PREPAID",
  "VOUCHER",
  "COURTESY",
]);

export function methodText(method: string): ReceiptText {
  return KNOWN_METHODS.has(method)
    ? k(`method.${method}`)
    : k("method.other", { method });
}

/** Os 6 ultimos caracteres alfanumericos, em maiusculas: o codigo curto. */
export function shortCode(id: string): string {
  return id
    .replace(/[^A-Za-z0-9]/g, "")
    .slice(-6)
    .toUpperCase();
}

/**
 * QUEM FEZ. O nome vem do servidor (um lote so de nomes, 6.2); sem nome a
 * frase diz isso — nunca o id de uma pessoa no lugar do nome.
 */
export function actorText(
  actor: ReceiptActor | null,
  prefix: "by" | "collectedBy",
): ReceiptText | null {
  if (!actor) return null;
  if (actor.kind === "COURIER") return k(`actor.${prefix}Courier`);
  if (actor.kind === "SYSTEM") return k(`actor.${prefix}System`);
  return actor.name
    ? k(`actor.${prefix}`, { name: actor.name })
    : k(`actor.${prefix}Unnamed`);
}

/**
 * A ESPECIE DE UMA REVISAO (ou da cabeca): esperado e sua composicao, fundo
 * de troco (custodia, fora do caixa), contado com o tipo da contagem,
 * diferenca, motivo e fundo devolvido. `prefix` separa as linhas da cabeca
 * das de cada revisao da linha do tempo.
 */
export function custodyRows(
  custody: ReceiptCustody,
  prefix: string,
): ReceiptRow[] {
  const rows: ReceiptRow[] = [];
  rows.push({
    id: `${prefix}expected`,
    label: k("custody.expected"),
    value:
      custody.expectedCashCents === null
        ? text(k("custody.expectedUnknown"))
        : money(custody.expectedCashCents),
    note:
      custody.expectedCashCents !== null && custody.cashSalesCents !== null
        ? custody.changeFundCents !== null && custody.changeFundCents !== 0
          ? k("custody.composition", {
              sales: { money: custody.cashSalesCents },
              fund: { money: custody.changeFundCents },
            })
          : k("custody.compositionSalesOnly", {
              sales: { money: custody.cashSalesCents },
            })
        : null,
  });
  if (custody.changeFundCents !== null && custody.changeFundCents !== 0) {
    rows.push({
      id: `${prefix}fund`,
      label: k("custody.fund"),
      value: money(custody.changeFundCents),
      note: k("custody.outsideRegister"),
    });
  }
  const count = custody.count;
  if (count) {
    if (
      count.kind === "NOT_APPLICABLE" ||
      count.kind === "NONE" ||
      count.countedCashCents === null
    ) {
      rows.push({
        id: `${prefix}count`,
        label: k("custody.count"),
        value: text(
          k(count.kind === "NONE" ? "custody.noRunCount" : "custody.nothingInCash"),
        ),
        tone: "muted",
      });
    } else {
      rows.push({
        id: `${prefix}count`,
        label: k("custody.counted"),
        value:
          count.countedCashCents === 0
            ? text(k("custody.countedNone"))
            : money(count.countedCashCents),
        note:
          count.kind === "CARRIED"
            ? count.fromSeq !== null
              ? k("countKind.CARRIED", { seq: count.fromSeq })
              : k("countKind.CARRIED_LEGACY")
            : k(`countKind.${count.kind}`),
      });
      if (count.differenceCents !== null) {
        rows.push({
          id: `${prefix}difference`,
          label: k("custody.difference"),
          value:
            count.differenceCents === 0
              ? text(k("custody.noDifference"))
              : money(count.differenceCents),
          tone:
            count.differenceCents === 0
              ? null
              : count.differenceCents < 0
                ? "danger"
                : "warning",
        });
      }
    }
    if (count.reason) {
      rows.push({
        id: `${prefix}reason`,
        label: k("custody.reason"),
        value: text({ raw: count.reason }),
      });
    }
  }
  if (custody.changeFundReturnedCents !== null) {
    rows.push({
      id: `${prefix}fundReturned`,
      label: k("custody.fundReturned"),
      value: money(custody.changeFundReturnedCents),
      note: k("custody.outsideRegister"),
    });
  }
  return rows;
}

const REVISION_KINDS = new Set([
  "COLLECT",
  "SETTLEMENT",
  "STOP_SETTLEMENT",
  "STOP_CLOSURE",
  "COUNT_CORRECTION",
]);

function revisionEntries(
  projection: RunReceiptProjection,
): ReceiptRevisionEntry[] {
  const { revisions } = projection;
  const headId = projection.current.receiptId;
  return revisions.map((revision) => {
    const pending = revision.settlement === "PENDING";
    const facts = custodyRows(revision.custody, `r-${revision.receiptId}-`);
    if (revision.stopsChanged.length > 0) {
      facts.push({
        id: `r-${revision.receiptId}-stops`,
        label: k("revisions.stopsChanged"),
        value: text({
          raw: revision.stopsChanged.map((entry) => entry.stopCode).join(", "),
        }),
      });
    }
    if (revision.partial) {
      facts.push({
        id: `r-${revision.receiptId}-partial`,
        label: k("revisions.composition"),
        value: text(k("revisions.partial")),
        tone: "muted",
      });
    }
    return {
      id: revision.receiptId,
      badge:
        revision.seq === null
          ? k("revisions.legacyBadge")
          : k("revisions.badge", { seq: revision.seq }),
      kind: REVISION_KINDS.has(revision.kind)
        ? k(`revisions.kind.${revision.kind}`)
        : { raw: revision.kind },
      at: revision.at,
      actor: actorText(revision.actor, "by"),
      settlement: pending
        ? revision.pendingReason
          ? k("revisions.pendingBecause", {
              reason: { text: reasonText(revision.pendingReason) },
            })
          : k("revisions.pending")
        : k("revisions.settled"),
      pending,
      facts,
      current: revision.receiptId === headId,
    };
  });
}

function timeRow(
  id: string,
  label: ReceiptText,
  at: string | null,
  empty: ReceiptText,
  note: ReceiptText | null,
): ReceiptRow {
  return {
    id,
    label,
    value: at ? { kind: "time", at } : text(empty),
    note,
    tone: at ? null : "muted",
  };
}

export function buildRunReceiptModel(
  projection: RunReceiptProjection,
): RunReceiptModel {
  const { run, times, state, current } = projection;
  const pending = isPendingState(state.financial);
  const revisionTotal = projection.revisions.length;
  const headIndex = projection.revisions.findIndex(
    (revision) => revision.receiptId === current.receiptId,
  );

  const sections: ReceiptSection[] = [];

  // 1. OS QUATRO RELOGIOS: presenca, gesto, acerto e fechamento. Nunca um so.
  sections.push({
    id: "times",
    title: k("times.title"),
    rows: [
      timeRow(
        "presence",
        k("times.presence"),
        times.returnedAt,
        k("times.notYet"),
        times.courierReportedReturnAt
          ? k("times.courierReported", {
              time: { time: times.courierReportedReturnAt },
            })
          : null,
      ),
      timeRow(
        "gesture",
        k("times.gesture"),
        times.collectedAt,
        k(state.financial === "CLOSED_BY_STOP_SETTLEMENT" ? "times.noGesture" : "times.notYet"),
        actorText(times.collectedBy, "by"),
      ),
      timeRow(
        "settlement",
        k("times.settlement"),
        times.settledAt,
        k(pending ? "times.settlementPending" : "times.notYet"),
        null,
      ),
      timeRow(
        "closure",
        k("times.closure"),
        times.closedAt,
        k("times.open"),
        null,
      ),
    ],
  });

  // 2. ESPECIE.
  sections.push({
    id: "cash",
    title: k("custody.title"),
    rows: custodyRows(current.custody, "cash-"),
  });

  // 3. ELETRONICOS, com a origem da forma.
  if (current.electronic.length > 0) {
    sections.push({
      id: "electronic",
      title: k("electronic.title"),
      rows: current.electronic.map((entry) => ({
        id: `electronic-${entry.deliveryId}-${entry.method}`,
        label: k("electronic.line", { code: entry.stopCode }),
        value: money(entry.cents),
        note: k("electronic.note", {
          method: { text: methodText(entry.method) },
          source: { text: k(`electronic.source.${entry.source}`) },
        }),
      })),
    });
  }

  // 4. PRE-PAGOS, com a prova.
  if (current.prepaid.length > 0) {
    sections.push({
      id: "prepaid",
      title: k("prepaid.title"),
      rows: current.prepaid.map((entry) => ({
        id: `prepaid-${entry.deliveryId}`,
        label: k("stops.code", { code: entry.stopCode }),
        value:
          entry.cents === null
            ? text(k("prepaid.unknownAmount"))
            : money(entry.cents),
        note: k(`prepaid.proof.${entry.proof}`),
      })),
    });
  }

  // 5. NAO RECEBIDOS E PENDENCIAS.
  const pendingRows: ReceiptRow[] = [];
  const reason = pending ? pendingReasonText(state.pendingReason) : null;
  if (pending) {
    pendingRows.push({
      id: "pending-settlement",
      label: k("pending.settlement"),
      value: text(reason ?? k("pending.waiting")),
      tone: "warning",
    });
  }
  for (const entry of current.notReceived) {
    pendingRows.push({
      id: `not-received-${entry.deliveryId}`,
      label: k("pending.notReceived", { code: entry.stopCode }),
      value: money(entry.remainingCents),
      tone: "warning",
    });
  }
  for (const entry of current.unknown) {
    pendingRows.push({
      id: `unknown-${entry.deliveryId}`,
      label: k("pending.unknown", { code: entry.stopCode }),
      value: money(entry.remainingCents),
      tone: "warning",
    });
  }
  if (pendingRows.length > 0) {
    sections.push({
      id: "pending",
      title: k("pending.title"),
      rows: pendingRows,
    });
  }

  // 6. PARADAS.
  if (current.stops.length > 0) {
    sections.push({
      id: "stops",
      title: k("stops.title"),
      rows: current.stops.map((stop) => ({
        id: `stop-${stop.deliveryId}`,
        label: k("stops.code", { code: stop.code }),
        value: text(k(`stops.kind.${stop.kind}`)),
        note: stop.settled
          ? k("stops.settled")
          : stop.remainingCents !== 0
            ? k("stops.openAmount", { amount: { money: stop.remainingCents } })
            : k("stops.open"),
        tone: stop.settled ? null : "warning",
      })),
    });
  }

  // 7. LANCAMENTOS (equipe): as referencias do razao, sem montar nada.
  const ledgerRows: ReceiptRow[] = current.ledgerRefs.paymentIds.map((id) => ({
    id: `payment-${id}`,
    label: k("ledger.payment"),
    value: text({ raw: shortCode(id) }),
  }));
  for (const id of current.ledgerRefs.cashRegisterIds) {
    ledgerRows.push({
      id: `register-${id}`,
      label: k("ledger.register"),
      value: text({ raw: shortCode(id) }),
    });
  }
  if (ledgerRows.length === 0) {
    ledgerRows.push({
      id: "ledger-none",
      label: k("ledger.payments"),
      value: text(
        k(
          state.financial === "SETTLED_NOTHING_TO_RECEIVE"
            ? "ledger.nothingToReceive"
            : "ledger.none",
        ),
      ),
      tone: "muted",
    });
  }
  sections.push({ id: "ledger", title: k("ledger.title"), rows: ledgerRows });

  // A REMUNERACAO: bloco IRMAO. Nenhuma linha daqui toca a especie.
  const remuneration = projection.remuneration;
  const remunerationRows: ReceiptRow[] = [
    {
      id: "remuneration-state",
      label: k("remuneration.stateLabel"),
      value: text(k(`remuneration.state.${remuneration.state}`)),
    },
  ];
  if (remuneration.cents !== null) {
    remunerationRows.push({
      id: "remuneration-total",
      label: k("remuneration.total"),
      value: money(remuneration.cents),
    });
  } else if (remuneration.calculatedCents !== null) {
    remunerationRows.push({
      id: "remuneration-partial",
      label: k("remuneration.partialLabel"),
      value: money(remuneration.calculatedCents),
      note: k("remuneration.partialNote"),
      tone: "warning",
    });
  }
  for (const entry of remuneration.perStop) {
    remunerationRows.push({
      id: `remuneration-${entry.deliveryId}`,
      label: k("stops.code", { code: entry.stopCode }),
      value:
        entry.cents === null
          ? text(
              entry.reasonCode
                ? remunerationReasonText(entry.reasonCode)
                : k("remuneration.noValue"),
            )
          : money(entry.cents),
      tone: entry.cents === null ? "muted" : null,
    });
  }
  remunerationRows.push({
    id: "remuneration-transfer",
    label: k("remuneration.transferLabel"),
    value: text(k("remuneration.notTracked")),
    tone: "muted",
  });

  return {
    header: {
      runCode: k("runCode", { code: run.code }),
      receiptCode: current.receiptCode
        ? k("short", { code: current.receiptCode })
        : null,
      courierName: run.courier.name,
      state: state.financial,
      stateText: k(`state.${state.financial}`),
      tone: stateToneOf(state.financial),
      revision:
        headIndex >= 0 && revisionTotal > 0
          ? k("revisionOf", { index: headIndex + 1, total: revisionTotal })
          : null,
      operator: actorText(times.collectedBy, "collectedBy"),
      legacy: projection.legacy ? k("legacy") : null,
    },
    sections,
    revisions: revisionEntries(projection),
    remuneration: {
      title: k("remuneration.title"),
      tag: k("remuneration.tag"),
      rows: remunerationRows,
    },
  };
}

/**
 * UMA LINHA DO HISTORICO (doca e caixa): os numeros da revisao cabeca, pelas
 * mesmas regras de texto do recibo.
 */
export type RunHistoryRowModel = {
  runId: string;
  receiptId: string | null;
  title: ReceiptText;
  courierName: string;
  dispatchedAt: string;
  state: RunFinancialState;
  stateText: ReceiptText;
  tone: ReceiptStateTone;
  reason: ReceiptText | null;
  facts: ReceiptRow[];
  badges: ReceiptText[];
};

export function historyRowOf(item: RunHistoryItem): RunHistoryRowModel {
  const facts: ReceiptRow[] = [
    {
      id: "stops",
      label: k("history.stopsLabel"),
      value: text(k("history.stops", { count: item.stopCount })),
    },
  ];
  if (item.expectedCashCents !== null) {
    facts.push({
      id: "expected",
      label: k("custody.expected"),
      value: money(item.expectedCashCents),
    });
  }
  if (item.countedCashCents !== null) {
    facts.push({
      id: "counted",
      label: k("custody.counted"),
      value:
        item.countedCashCents === 0
          ? text(k("custody.countedNone"))
          : money(item.countedCashCents),
    });
  } else if (item.collectedAt !== null) {
    facts.push({
      id: "counted",
      label: k("custody.count"),
      value: text(k("custody.nothingInCash")),
      tone: "muted",
    });
  }
  if (item.differenceCents !== null && item.differenceCents !== 0) {
    facts.push({
      id: "difference",
      label: k("custody.difference"),
      value: money(item.differenceCents),
      tone: item.differenceCents < 0 ? "danger" : "warning",
    });
  }
  const badges: ReceiptText[] = [];
  if (item.revisionCount > 1) {
    badges.push(k("history.revised", { count: item.revisionCount }));
  }
  if (item.legacy) badges.push(k("legacy"));
  return {
    runId: item.runId,
    receiptId: item.latestReceiptId,
    title: k("runCode", { code: item.code }),
    courierName: item.courier.name,
    dispatchedAt: item.dispatchedAt,
    state: item.financialState,
    stateText: k(`state.${item.financialState}`),
    tone: stateToneOf(item.financialState),
    // O motivo so aparece quando o estado nao o diz: "caixa fechado" e
    // "parada nao recebida" ja estao no rotulo do estado.
    reason:
      item.financialState === "PENDING_OTHER"
        ? pendingReasonText(item.pendingReason)
        : null,
    facts,
    badges,
  };
}
