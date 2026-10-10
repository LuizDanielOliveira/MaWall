import {
  ledgerFamily,
  type NormalizedSettlementRow,
  type ParsedReleasedMoneyReport,
} from './mercadopago-released-money.parser';

/**
 * O CASADOR: cada linha do relatorio contra o razao (`PaymentCharge` e
 * `RefundIntent`), e o razao contra o relatorio ("cobranca sem liberacao").
 *
 * Modulo PURO: recebe retratos ja lidos do banco (e ja ESCOPADOS por tenant e
 * filial — o casador nao sabe de quem sao) e devolve status por linha e um
 * resumo por dia. A chave e `SOURCE_ID` = `PaymentCharge.providerChargeId`,
 * unica por provedor no schema.
 *
 * O caso que um casador ingenuo erra, e que o spec protege: em setembro/2026 os
 * tres pagamentos foram integralmente estornados (reserva x2 + refund). O
 * pagamento continua MATCHED (o bruto bate com a cobranca) e o refund vira
 * REFUND_MATCHED contra o `RefundIntent` SUCCEEDED — o liquido do dia e zero e
 * nada e "valor divergente".
 *
 * O segundo caso que um casador ingenuo erra: o MESMO `SOURCE_ID` liberado
 * duas vezes no arquivo. Uma cobranca so pode casar UMA linha de pagamento
 * (e um `RefundIntent`, uma de estorno); a segunda ocorrencia e uma liberacao
 * em dobro — exatamente a diferenca que a conciliacao existe para acusar — e
 * vira AMOUNT_MISMATCH / REFUND_MISMATCH com `DUPLICATE_RELEASE`, mais o aviso
 * `DUPLICATE_SOURCE_ID:<id>` no resumo. Num arquivo do proprio provedor o
 * saldo fecharia, entao `balanceConsistent` nao acusaria: e este o unico ponto
 * que acusa.
 */
export const SETTLEMENT_MATCH_STATUSES = [
  'MATCHED',
  'UNMATCHED_NO_CHARGE',
  'AMOUNT_MISMATCH',
  'REFUND_MATCHED',
  'REFUND_MISMATCH',
  'REFUND_WITHOUT_INTENT',
  'RESERVE',
  'BALANCE_ROW',
  'IGNORED',
] as const;

export type SettlementMatchStatus = (typeof SETTLEMENT_MATCH_STATUSES)[number];

/** Retrato de `PaymentCharge` suficiente para casar; nunca o modelo inteiro. */
export type SettlementChargeSnapshot = {
  id: string;
  /**
   * Filial dona da cobranca. Com conta Mercado Pago COMPARTILHADA entre
   * filiais do mesmo tenant, o casador recebe tambem as cobrancas das filiais
   * irmas (mesmo `accountRef`), e esta e a unica forma de saber de quem e.
   */
  branchId?: string;
  providerChargeId: string | null;
  amountCents: number;
  feeCents: number | null;
  netCents: number | null;
  status: string;
  rail: string;
  paidAt: Date | null;
  settledAt: Date | null;
  settlementDate: Date | null;
};

export type SettlementRefundSnapshot = {
  id: string;
  paymentChargeId: string;
  amountCents: number;
  providerRefundedCents: number | null;
  status: string;
  outcome: string | null;
  providerConfirmedAt: Date | null;
};

export type MatchedSettlementRow = NormalizedSettlementRow & {
  matchStatus: SettlementMatchStatus;
  paymentChargeId: string | null;
  refundIntentId: string | null;
  /**
   * `GROSS:<csv>/<cobranca>`, `FEE:<csv>/<cobranca>`, `STATUS:<x>`,
   * `DUPLICATE_RELEASE` (segunda linha do mesmo SOURCE_ID no arquivo)...
   */
  mismatchDetail: string | null;
};

/** Detalhe da segunda (terceira...) linha do mesmo `SOURCE_ID` e tipo. */
export const DUPLICATE_RELEASE_DETAIL = 'DUPLICATE_RELEASE';

export type ChargeWithoutRelease = {
  id: string;
  branchId: string | null;
  providerChargeId: string | null;
  amountCents: number;
  rail: string;
  status: string;
  paidAt: string | null;
  /**
   * Quando o razao espera a liberacao: `settlementDate` (o
   * `money_release_date` do provedor) ou, sem ele, o proprio pagamento.
   */
  expectedReleaseAt: string | null;
  /** Dia (no fuso do relatorio) em que o dinheiro devia ter sido liberado. */
  day: string | null;
};

export type SettlementDaySummary = {
  day: string;
  rows: number;
  /** Liquido creditado pelos PAGAMENTOS do dia (reservas se anulam). */
  creditsCents: number;
  /** Liquido debitado pelos ESTORNOS do dia. */
  debitsCents: number;
  /** Taxa liquida (retida no pagamento, devolvida no estorno). */
  feesCents: number;
  matched: number;
  unmatchedNoCharge: number;
  amountMismatch: number;
  refundMatched: number;
  refundMismatch: number;
  refundWithoutIntent: number;
  reserve: number;
  ignored: number;
  chargesWithoutRelease: number;
  /**
   * CHARGEBACK E SAQUE (09/10/2026). Ficam IGNORED ("atencao") como antes,
   * mas o dinheiro deles agora entra no fechamento do dia: linhas de
   * chargeback/disputa/mediacao e de saque/payout, com credito e debito
   * separados (o `_cancel` devolve).
   */
  chargebacks: number;
  chargebackDebitsCents: number;
  chargebackCreditsCents: number;
  withdrawals: number;
  withdrawalDebitsCents: number;
  withdrawalCreditsCents: number;
  /** Demais linhas ignoradas (frete, imposto, antecipacao...). */
  otherDebitsCents: number;
  otherCreditsCents: number;
  /**
   * O SALDO DO DIA: soma de credito menos debito de TODA linha do razao do
   * dia (pagamento, estorno, reserva, chargeback, saque e o resto). E o que a
   * conta andou no dia; somado de ponta a ponta fecha abertura -> fechamento.
   */
  netCents: number;
};

export type SettlementMatchSummary = {
  byStatus: Record<SettlementMatchStatus, number>;
  days: SettlementDaySummary[];
  creditsCents: number;
  debitsCents: number;
  feesCents: number;
  chargebackDebitsCents: number;
  withdrawalDebitsCents: number;
  /** Soma de `netCents` dos dias: abertura + isto = fechamento. */
  netCents: number;
  openingBalanceCents: number | null;
  closingBalanceCents: number | null;
  balanceConsistent: boolean;
  chargesWithoutRelease: ChargeWithoutRelease[];
  /** Codigos curtos (`FEE_UNREPORTED:<sourceId>`), nunca texto do arquivo. */
  warnings: string[];
};

export type SettlementMatchOptions = {
  /** Janela em que uma cobranca paga SEM linha no relatorio e diferenca. */
  windowStart: Date | null;
  windowEnd: Date | null;
  /** Offset do relatorio (`-03:00`), para agrupar `paidAt` por dia. */
  utcOffset: string;
  /** Filial que importa; cobranca de outra filial vira casamento "irmao". */
  ownBranchId?: string;
};

/** Marca no `mismatchDetail` de linha casada com cobranca de filial irma. */
export const SIBLING_BRANCH_DETAIL = 'SIBLING_BRANCH';

/**
 * CONTA COMPARTILHADA (09/10/2026). O relatorio e da CONTA do Mercado Pago,
 * nao da filial: com duas filiais na mesma conta, as vendas da outra filial
 * apareciam como "Liberado sem cobranca". O servico agora entrega ao casador
 * as cobrancas de todas as filiais do MESMO tenant que receberam nessa conta
 * (`PaymentCharge.accountRef`). A linha casa normalmente; o vinculo por
 * chave estrangeira (`paymentChargeId`/`refundIntentId`) so existe na mesma
 * filial (`PaymentSettlementEntry_charge_scope_fkey`), entao o casamento com
 * irma fica com os ids nulos e `SIBLING_BRANCH:<filial>` no detalhe — a
 * cobranca continua achavel pelo `SOURCE_ID`, que e unico por provedor.
 */
function scopeToOwnBranch(
  row: MatchedSettlementRow,
  charge: SettlementChargeSnapshot | undefined,
  ownBranchId: string | undefined,
): MatchedSettlementRow {
  if (!charge || !ownBranchId || !charge.branchId) return row;
  if (charge.branchId === ownBranchId) return row;
  const tag = `${SIBLING_BRANCH_DETAIL}:${charge.branchId}`;
  return {
    ...row,
    paymentChargeId: null,
    refundIntentId: null,
    mismatchDetail: row.mismatchDetail ? `${row.mismatchDetail};${tag}` : tag,
  };
}

export type SettlementMatchResult = {
  rows: MatchedSettlementRow[];
  summary: SettlementMatchSummary;
};

/** Estados em que o razao afirma que o dinheiro ENTROU. */
const RELEASABLE_CHARGE_STATUSES = new Set([
  'PAID',
  'SETTLED',
  'DISPUTED',
  'CHARGED_BACK',
]);

const REFUND_CONFIRMED_STATUS = 'SUCCEEDED';
const REFUND_CONFIRMED_OUTCOME = 'REFUNDED';

/** `2026-09-25` de um instante, no offset impresso pelo relatorio. */
export function dayInOffset(instant: Date, utcOffset: string): string {
  const match = /^([+-])(\d{2}):(\d{2})$/u.exec(utcOffset);
  const minutes = match
    ? (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3]))
    : 0;
  return new Date(instant.getTime() + minutes * 60_000)
    .toISOString()
    .slice(0, 10);
}

export function emptyDay(day: string): SettlementDaySummary {
  return {
    day,
    rows: 0,
    creditsCents: 0,
    debitsCents: 0,
    feesCents: 0,
    matched: 0,
    unmatchedNoCharge: 0,
    amountMismatch: 0,
    refundMatched: 0,
    refundMismatch: 0,
    refundWithoutIntent: 0,
    reserve: 0,
    ignored: 0,
    chargesWithoutRelease: 0,
    chargebacks: 0,
    chargebackDebitsCents: 0,
    chargebackCreditsCents: 0,
    withdrawals: 0,
    withdrawalDebitsCents: 0,
    withdrawalCreditsCents: 0,
    otherDebitsCents: 0,
    otherCreditsCents: 0,
    netCents: 0,
  };
}

/** O minimo de uma linha do razao para entrar no fechamento do dia. */
export type SettlementDayRow = {
  matchStatus: SettlementMatchStatus;
  description: string;
  netCreditCents: number;
  netDebitCents: number;
  feeCents: number;
};

/**
 * UMA regra de fechamento do dia, usada no import (`summarize`) e na leitura
 * por dia (`listDays`): ate 09/10/2026 eram duas copias, e uma linha de saque
 * nao entrava em nenhuma.
 */
export function addRowToDay(day: SettlementDaySummary, row: SettlementDayRow) {
  day.rows += 1;
  switch (row.matchStatus) {
    case 'MATCHED':
      day.matched += 1;
      break;
    case 'UNMATCHED_NO_CHARGE':
      day.unmatchedNoCharge += 1;
      break;
    case 'AMOUNT_MISMATCH':
      day.amountMismatch += 1;
      break;
    case 'REFUND_MATCHED':
      day.refundMatched += 1;
      break;
    case 'REFUND_MISMATCH':
      day.refundMismatch += 1;
      break;
    case 'REFUND_WITHOUT_INTENT':
      day.refundWithoutIntent += 1;
      break;
    case 'RESERVE':
      day.reserve += 1;
      break;
    case 'IGNORED':
      day.ignored += 1;
      break;
    default:
      break;
  }
  day.netCents += row.netCreditCents - row.netDebitCents;
  switch (ledgerFamily(row.description)) {
    case 'PAYMENT':
      day.creditsCents += row.netCreditCents;
      day.feesCents += row.feeCents;
      break;
    case 'REFUND':
      day.debitsCents += row.netDebitCents;
      day.feesCents += row.feeCents;
      break;
    case 'CHARGEBACK':
      day.chargebacks += 1;
      day.chargebackDebitsCents += row.netDebitCents;
      day.chargebackCreditsCents += row.netCreditCents;
      break;
    case 'WITHDRAWAL':
      day.withdrawals += 1;
      day.withdrawalDebitsCents += row.netDebitCents;
      day.withdrawalCreditsCents += row.netCreditCents;
      break;
    case 'OTHER':
      day.otherDebitsCents += row.netDebitCents;
      day.otherCreditsCents += row.netCreditCents;
      break;
    case 'RESERVE':
    default:
      break;
  }
}

function emptyByStatus(): Record<SettlementMatchStatus, number> {
  const result = {} as Record<SettlementMatchStatus, number>;
  for (const status of SETTLEMENT_MATCH_STATUSES) result[status] = 0;
  return result;
}

export function matchSettlementRows(
  report: ParsedReleasedMoneyReport,
  charges: readonly SettlementChargeSnapshot[],
  refunds: readonly SettlementRefundSnapshot[],
  options: SettlementMatchOptions,
): SettlementMatchResult {
  const chargeBySourceId = new Map<string, SettlementChargeSnapshot>();
  for (const charge of charges) {
    if (charge.providerChargeId) {
      chargeBySourceId.set(charge.providerChargeId, charge);
    }
  }
  const refundByChargeId = new Map<string, SettlementRefundSnapshot>();
  for (const refund of refunds) {
    refundByChargeId.set(refund.paymentChargeId, refund);
  }

  const warnings: string[] = [];
  const releasedSourceIds = new Set<string>();
  // SOURCE_IDs ja casados como pagamento e como estorno NESTE arquivo: a
  // segunda linha do mesmo id e liberacao em dobro, nao um segundo casamento.
  const seen = { payments: new Set<string>(), refunds: new Set<string>() };
  const rows: MatchedSettlementRow[] = report.rows.map((row) =>
    scopeToOwnBranch(
      matchRow(
        row,
        chargeBySourceId,
        refundByChargeId,
        warnings,
        releasedSourceIds,
        seen,
      ),
      row.sourceId ? chargeBySourceId.get(row.sourceId) : undefined,
      options.ownBranchId,
    ),
  );

  const chargesWithoutRelease = findChargesWithoutRelease(
    charges,
    releasedSourceIds,
    options,
  );

  return {
    rows,
    summary: summarize(report, rows, chargesWithoutRelease, warnings),
  };
}

/**
 * Registra o `SOURCE_ID` no conjunto do tipo e diz se ele JA estava la. A
 * primeira ocorrencia casa normalmente; da segunda em diante e liberacao em
 * dobro, com aviso no resumo (um por linha repetida).
 */
function duplicateOf(
  sourceId: string | null,
  bucket: Set<string>,
  warnings: string[],
): boolean {
  if (!sourceId) return false;
  if (bucket.has(sourceId)) {
    warnings.push(`DUPLICATE_SOURCE_ID:${sourceId}`);
    return true;
  }
  bucket.add(sourceId);
  return false;
}

function matchRow(
  row: NormalizedSettlementRow,
  chargeBySourceId: Map<string, SettlementChargeSnapshot>,
  refundByChargeId: Map<string, SettlementRefundSnapshot>,
  warnings: string[],
  releasedSourceIds: Set<string>,
  seen: { payments: Set<string>; refunds: Set<string> },
): MatchedSettlementRow {
  const base = {
    ...row,
    paymentChargeId: null as string | null,
    refundIntentId: null as string | null,
    mismatchDetail: null as string | null,
  };
  if (row.kind === 'BALANCE_ROW') {
    return { ...base, matchStatus: 'BALANCE_ROW' };
  }
  if (row.kind === 'IGNORED') {
    return { ...base, matchStatus: 'IGNORED' };
  }
  const charge = row.sourceId ? chargeBySourceId.get(row.sourceId) : undefined;

  if (row.kind === 'RESERVE') {
    return {
      ...base,
      matchStatus: 'RESERVE',
      paymentChargeId: charge?.id ?? null,
    };
  }

  if (row.kind === 'PAYMENT') {
    if (row.sourceId) releasedSourceIds.add(row.sourceId);
    if (duplicateOf(row.sourceId, seen.payments, warnings)) {
      // A cobranca ja casou a primeira linha. Esta e dinheiro liberado DE NOVO
      // pelo mesmo id: diferenca de valor do dia, apontando para a cobranca
      // quando ela existe.
      return charge
        ? {
            ...base,
            matchStatus: 'AMOUNT_MISMATCH',
            paymentChargeId: charge.id,
            mismatchDetail: DUPLICATE_RELEASE_DETAIL,
          }
        : {
            ...base,
            matchStatus: 'UNMATCHED_NO_CHARGE',
            mismatchDetail: DUPLICATE_RELEASE_DETAIL,
          };
    }
    if (!charge) {
      return { ...base, matchStatus: 'UNMATCHED_NO_CHARGE' };
    }
    if (row.grossCents !== charge.amountCents) {
      return {
        ...base,
        matchStatus: 'AMOUNT_MISMATCH',
        paymentChargeId: charge.id,
        mismatchDetail: `GROSS:${row.grossCents}/${charge.amountCents}`,
      };
    }
    if (!RELEASABLE_CHARGE_STATUSES.has(charge.status)) {
      // O provedor liberou dinheiro de uma cobranca que o razao nao considera
      // paga: e diferenca de ESTADO, nao de valor, e o detalhe diz qual.
      return {
        ...base,
        matchStatus: 'AMOUNT_MISMATCH',
        paymentChargeId: charge.id,
        mismatchDetail: `STATUS:${charge.status}`,
      };
    }
    const reportedFee = -row.feeCents;
    if (charge.feeCents !== null && charge.feeCents !== reportedFee) {
      return {
        ...base,
        matchStatus: 'AMOUNT_MISMATCH',
        paymentChargeId: charge.id,
        mismatchDetail: `FEE:${reportedFee}/${charge.feeCents}`,
      };
    }
    if (charge.feeCents === null) {
      // Nulo e nulo honesto (ver `PaymentCharge.feeCents`): a cobranca nunca
      // soube a taxa. Nao vira divergencia — vira aviso de que o razao ainda
      // nao tem esse numero.
      warnings.push(`FEE_UNREPORTED:${row.sourceId ?? '?'}`);
    }
    // LIQUIDO (09/10/2026): bruto e taxa podiam bater e o liquido creditado
    // nao — antecipacao, juros de parcelamento ou outra tarifa descontada
    // fora de MP_FEE_AMOUNT. O razao espera `netCents` (o
    // `net_received_amount` do provedor) ou, sem ele, bruto menos taxa. O
    // imposto retido (`TAXES_AMOUNT`, negativo) volta para a conta antes de
    // comparar: ele nao e tarifa e o provedor nao o desconta do liquido da
    // cobranca. Sem taxa nem liquido no razao nao ha o que comparar.
    const expectedNet = expectedNetCents(charge);
    const reportedNet = row.netCreditCents - row.taxesCents;
    if (expectedNet !== null && reportedNet !== expectedNet) {
      return {
        ...base,
        matchStatus: 'AMOUNT_MISMATCH',
        paymentChargeId: charge.id,
        mismatchDetail: `NET:${reportedNet}/${expectedNet}`,
      };
    }
    return { ...base, matchStatus: 'MATCHED', paymentChargeId: charge.id };
  }

  // REFUND
  const duplicateRefund = duplicateOf(row.sourceId, seen.refunds, warnings);
  if (!charge) {
    return {
      ...base,
      matchStatus: 'UNMATCHED_NO_CHARGE',
      mismatchDetail: duplicateRefund ? DUPLICATE_RELEASE_DETAIL : 'REFUND',
    };
  }
  const intent = refundByChargeId.get(charge.id);
  if (duplicateRefund) {
    // Um `RefundIntent` por cobranca (unique no schema): a primeira linha de
    // estorno ja o casou; a segunda e devolucao em dobro.
    return {
      ...base,
      matchStatus: 'REFUND_MISMATCH',
      paymentChargeId: charge.id,
      refundIntentId: intent?.id ?? null,
      mismatchDetail: DUPLICATE_RELEASE_DETAIL,
    };
  }
  if (!intent) {
    return {
      ...base,
      matchStatus: 'REFUND_WITHOUT_INTENT',
      paymentChargeId: charge.id,
    };
  }
  const expectedCents = intent.providerRefundedCents ?? intent.amountCents;
  const refundedCents = Math.abs(row.grossCents);
  if (refundedCents !== expectedCents) {
    return {
      ...base,
      matchStatus: 'REFUND_MISMATCH',
      paymentChargeId: charge.id,
      refundIntentId: intent.id,
      mismatchDetail: `GROSS:${refundedCents}/${expectedCents}`,
    };
  }
  if (
    intent.status !== REFUND_CONFIRMED_STATUS ||
    (intent.outcome !== null && intent.outcome !== REFUND_CONFIRMED_OUTCOME)
  ) {
    return {
      ...base,
      matchStatus: 'REFUND_MISMATCH',
      paymentChargeId: charge.id,
      refundIntentId: intent.id,
      mismatchDetail: `STATUS:${intent.status}${intent.outcome ? `/${intent.outcome}` : ''}`,
    };
  }
  return {
    ...base,
    matchStatus: 'REFUND_MATCHED',
    paymentChargeId: charge.id,
    refundIntentId: intent.id,
  };
}

/** O liquido que o razao espera da cobranca, ou `null` se nao sabe. */
export function expectedNetCents(
  charge: Pick<
    SettlementChargeSnapshot,
    'amountCents' | 'feeCents' | 'netCents'
  >,
): number | null {
  if (charge.netCents !== null) return charge.netCents;
  if (charge.feeCents !== null) return charge.amountCents - charge.feeCents;
  return null;
}

/**
 * QUANDO O DINHEIRO DEVIA APARECER NO RELATORIO DE LIBERACOES.
 *
 * O relatorio lista LIBERACOES, nao pagamentos. Cartao com prazo de
 * recebimento (14 ou 30 dias, conforme a conta) e pago hoje e liberado
 * depois: o `money_release_date` que o provedor devolve na consulta fica em
 * `PaymentCharge.settlementDate`. Ate 09/10/2026 o casador usava `paidAt`, e
 * toda cobranca de cartao paga dentro da janela e liberada depois dela virava
 * "cobranca sem liberacao" (vermelho) num relatorio perfeitamente correto —
 * so a conta com recebimento na hora (o caso da transcricao de setembro)
 * escapava. Sem `settlementDate` (o provedor nao informou), vale o pagamento,
 * que e o comportamento anterior.
 */
export function expectedReleaseAt(
  charge: Pick<SettlementChargeSnapshot, 'paidAt' | 'settlementDate'>,
): Date | null {
  return charge.settlementDate ?? charge.paidAt;
}

/**
 * COBRANCA SEM LIBERACAO: o razao diz que entrou, o relatorio nao mostra.
 *
 * So dentro da janela — antes do primeiro instante do relatorio ou depois do
 * ultimo dia coberto, a ausencia nao prova nada (o dinheiro pode liberar
 * amanha). A janela vem do servico, que fecha o ultimo dia no offset do
 * relatorio e nao no UTC do servidor. O instante comparado com a janela e a
 * LIBERACAO esperada (`expectedReleaseAt`), nao o pagamento.
 */
export function findChargesWithoutRelease(
  charges: readonly SettlementChargeSnapshot[],
  releasedSourceIds: ReadonlySet<string>,
  options: SettlementMatchOptions,
): ChargeWithoutRelease[] {
  if (!options.windowStart || !options.windowEnd) return [];
  const start = options.windowStart.getTime();
  const end = options.windowEnd.getTime();
  const result: ChargeWithoutRelease[] = [];
  for (const charge of charges) {
    if (!RELEASABLE_CHARGE_STATUSES.has(charge.status)) continue;
    if (charge.status === 'CHARGED_BACK') continue;
    if (!charge.paidAt) continue;
    const expected = expectedReleaseAt(charge);
    if (!expected) continue;
    const releaseAt = expected.getTime();
    if (releaseAt < start || releaseAt > end) continue;
    if (
      charge.providerChargeId &&
      releasedSourceIds.has(charge.providerChargeId)
    ) {
      continue;
    }
    result.push({
      id: charge.id,
      branchId: charge.branchId ?? null,
      providerChargeId: charge.providerChargeId,
      amountCents: charge.amountCents,
      rail: charge.rail,
      status: charge.status,
      paidAt: charge.paidAt.toISOString(),
      expectedReleaseAt: expected.toISOString(),
      day: dayInOffset(expected, options.utcOffset),
    });
  }
  return result.sort((a, b) => (a.paidAt ?? '').localeCompare(b.paidAt ?? ''));
}

function summarize(
  report: ParsedReleasedMoneyReport,
  rows: readonly MatchedSettlementRow[],
  chargesWithoutRelease: readonly ChargeWithoutRelease[],
  warnings: readonly string[],
): SettlementMatchSummary {
  const byStatus = emptyByStatus();
  const days = new Map<string, SettlementDaySummary>();
  const dayOf = (day: string) => {
    let entry = days.get(day);
    if (!entry) {
      entry = emptyDay(day);
      days.set(day, entry);
    }
    return entry;
  };

  for (const row of rows) {
    byStatus[row.matchStatus] += 1;
    if (row.matchStatus === 'BALANCE_ROW' || !row.settlementDay) continue;
    addRowToDay(dayOf(row.settlementDay), row);
  }

  for (const charge of chargesWithoutRelease) {
    if (charge.day) dayOf(charge.day).chargesWithoutRelease += 1;
  }

  const sortedDays = [...days.values()].sort((a, b) =>
    a.day.localeCompare(b.day),
  );
  const total = (pick: (day: SettlementDaySummary) => number) =>
    sortedDays.reduce((sum, day) => sum + pick(day), 0);
  return {
    byStatus,
    days: sortedDays,
    creditsCents: total((day) => day.creditsCents),
    debitsCents: total((day) => day.debitsCents),
    feesCents: total((day) => day.feesCents),
    chargebackDebitsCents: total((day) => day.chargebackDebitsCents),
    withdrawalDebitsCents: total((day) => day.withdrawalDebitsCents),
    netCents: total((day) => day.netCents),
    openingBalanceCents: report.openingBalanceCents,
    closingBalanceCents: report.closingBalanceCents,
    balanceConsistent: report.balanceConsistent,
    chargesWithoutRelease: [...chargesWithoutRelease],
    warnings: [...warnings],
  };
}
