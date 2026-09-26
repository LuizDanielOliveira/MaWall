import { createHash } from 'node:crypto';
import type {
  DeliveryStatus,
  OrderOrigin,
  PaymentMethod,
  Prisma,
  PublicOrderPaymentIntent,
} from '@prisma/client';
import { codigoPendente } from './delivery-door-code';

/**
 * O RESUMO DO RECOLHIMENTO — modulo PURO (26/09/2026).
 *
 * O funcionario da central recebe o motoboy de volta e clica UMA vez: o
 * sistema precisa dizer, antes do clique, quanta ESPECIE deve estar na mao
 * dele (a receita em dinheiro das paradas mais o fundo de troco que saiu
 * com ele), o que foi pago em cartao/pix/vale (que nunca vira nota na gaveta),
 * o que ja estava pago online e o que o sistema NAO SABE. Toda essa conta e
 * feita aqui, sem banco, para ser provavel caso a caso — e para que o painel
 * (`DeliveryRunDto.collect`), a leitura da corrida (`GET /delivery/runs/:id`)
 * e o comando de recolher (`POST .../collect`) leiam a MESMA verdade. Duas
 * copias desta conta divergiriam na primeira correcao feita so numa.
 *
 * NULO E NULO. Quando ha uma parada com saldo na porta e forma de pagamento
 * desconhecida (cartao sem dizer se foi credito ou debito, pedido de balcao
 * sem forma gravada), `expectedCashCents` e `null` — o sistema nao afirma um
 * numero que nao sabe. O operador resolve a excecao no recolhimento, com
 * `resolutions`, e so entao o numero existe.
 *
 * `summaryVersion` e o hash das ENTRADAS relevantes (paradas + fundo). O
 * comando de recolher devolve conflito quando o hash do que o operador viu
 * difere do que o banco tem agora sob trava: um pagamento parcial na conta
 * feito enquanto a moto estava na rua muda o esperado, e o operador precisa
 * ver o numero novo antes de declarar que recebeu.
 */

export type DeliveryRunPhase = 'ON_ROUTE' | 'RETURNING' | 'AT_STORE' | 'CLOSED';

export type CollectBlockerCode =
  'STOP_PENDING' | 'CODE_PENDING' | 'ALREADY_COLLECTED' | 'PAYMENT_UNKNOWN';

export type CollectBlocker = {
  code: CollectBlockerCode;
  deliveryId?: string;
  message: string;
};

/**
 * As formas que a baixa aceita na porta — o MESMO conjunto de
 * `DELIVERY_PAYMENT_METHODS` em `delivery.dto.ts`. Escrito aqui como tipo
 * porque este modulo e puro e nao importa DTO; ha teste comparando os dois.
 */
export type RunSettlementMethod =
  'CASH' | 'CREDIT_MACHINE' | 'DEBIT_MACHINE' | 'PIX_EXTERNAL' | 'VOUCHER';

export const RUN_SETTLEMENT_METHODS: readonly RunSettlementMethod[] =
  Object.freeze([
    'CASH',
    'CREDIT_MACHINE',
    'DEBIT_MACHINE',
    'PIX_EXTERNAL',
    'VOUCHER',
  ] as const);

export function isRunSettlementMethod(
  value: unknown,
): value is RunSettlementMethod {
  return (
    typeof value === 'string' &&
    (RUN_SETTLEMENT_METHODS as readonly string[]).includes(value)
  );
}

export type DeliveryRunCollectBlock = {
  eligible: boolean;
  blockers: CollectBlocker[];
  expectedCashCents: number | null;
  cashSalesCents: number;
  changeFundCents: number;
  electronic: Array<{
    deliveryId: string;
    method: PaymentMethod;
    cents: number;
    declared: boolean;
  }>;
  prepaidCents: number;
  alreadySettledCents: number;
  unknown: Array<{ deliveryId: string; remainingCents: number }>;
  summaryVersion: string;
};

export type DeliveryRunDto = {
  id: string;
  legacy: boolean;
  version: number;
  courierId: string;
  dispatchedAt: string;
  stopIds: string[];
  changeFundCents: number | null;
  returnDueAt: string | null;
  courierReportedReturnAt: string | null;
  returnedAt: string | null;
  collectedAt: string | null;
  collectionReceiptId: string | null;
  settlementPendingReason: string | null;
  closedAt: string | null;
  phase: DeliveryRunPhase;
  collect: DeliveryRunCollectBlock;
};

/** A PARADA como o resumo precisa dela. Nada de PII: so dinheiro e estado. */
export type RunStopInput = {
  deliveryId: string;
  routeSeq: number | null;
  status: DeliveryStatus;
  settledAt: Date | null;
  returnedAt: Date | null;
  courierReportedReturnAt: Date | null;
  returnDueAt: Date | null;
  paymentStatus: string;
  paymentMethod: PaymentMethod | null;
  totalCents: number;
  amountReceivedCents: number | null;
  changeCents: number;
  courierDeclaredPaymentMethod: PaymentMethod | null;
  courierDeclaredTenderedCents: number | null;
  /** A conta do pedido. `null` = sem conta vinculada (nao e "zero devido"). */
  bill: { totalCents: number; paidCents: number } | null;
  /** O ticket do pedido publico: a intencao e a nota combinada. */
  ticket: {
    paymentIntent: PublicOrderPaymentIntent | null;
    cashTenderedCents: number | null;
  } | null;
  /** `codigoPendente(row)` — ha codigo da porta nao conferido nem liberado. */
  requiresCode: boolean;
  /**
   * Pedido de parceiro PAGO NO APLICATIVO sem conta local: o unico caso em
   * que "nao ha o que receber" e verdade sem uma conta dizendo isso.
   */
  partnerPrepaid: boolean;
};

/** A LINHA DA CORRIDA. `id` nulo = grupo legado (sem `DeliveryRun`). */
export type RunHeadInput = {
  id: string | null;
  version: number;
  courierId: string;
  dispatchedAt: Date;
  changeFundCents: number | null;
  returnDueAt: Date | null;
  courierReportedReturnAt: Date | null;
  returnedAt: Date | null;
  collectedAt: Date | null;
  collectionReceiptId: string | null;
  settlementPendingReason: string | null;
  closedAt: Date | null;
};

/** O que o operador decidiu sobre uma parada cuja forma o sistema nao sabia. */
export type StopResolutionInput = {
  deliveryId: string;
  paymentMethod?: RunSettlementMethod;
  tenderedCents?: number;
  payments?: Array<{
    method: string;
    amountCents: number;
    tenderedCents?: number;
  }>;
};

/** Uma parcela planejada: o que vira `ExternalPaymentRecord` na baixa. */
export type PlannedPart = {
  method: RunSettlementMethod;
  amountCents: number;
  tenderedCents: number;
  changeCents: number;
};

export type StopPlanKind =
  /** Ja baixada por outro caminho (`settledAt`). Nao se repete. */
  | 'SETTLED'
  /** Cancelada: nao cobra, nao volta dinheiro. */
  | 'CANCELLED'
  /** Pago antes da porta (online, parceiro, conta sem saldo): baixa sem dinheiro. */
  | 'PREPAID'
  /** Especie na mao do motoboy. */
  | 'CASH'
  /** Cartao, pix ou vale recebidos na porta: registra, nao soma na especie. */
  | 'ELECTRONIC'
  /** Saldo na porta sem forma conhecida: excecao a resolver. */
  | 'UNKNOWN';

export type StopPlan = {
  deliveryId: string;
  kind: StopPlanKind;
  /**
   * Ainda na rua ou na bancada (nem entregue nem cancelada). O DINHEIRO dela
   * ja entra no esperado — o operador ve o que vai receber quando a corrida
   * fechar —, mas a corrida nao se recolhe com ela aberta (`STOP_PENDING`).
   */
  pending: boolean;
  /** O que falta da conta (ou o total, sem conta). Zero quando nada e devido. */
  remainingCents: number;
  parts: PlannedPart[];
  /** A forma veio da declaracao do motoboy ou da resolucao do operador. */
  declared: boolean;
  /** Por que `UNKNOWN`, para a tela dizer em vez de calar. */
  unknownReason:
    | 'NO_METHOD'
    | 'CARD_BRAND_UNKNOWN'
    | 'ONLINE_NOT_CONFIRMED'
    | 'NO_ACCOUNT'
    | null;
};

export type CollectSummary = {
  collect: DeliveryRunCollectBlock;
  plan: StopPlan[];
};

/** A ordem da rua: `routeSeq` manda (nulo no fim) e o id desempata. */
export function compareRunStops(
  left: { routeSeq: number | null; deliveryId: string },
  right: { routeSeq: number | null; deliveryId: string },
): number {
  const l = left.routeSeq ?? Number.MAX_SAFE_INTEGER;
  const r = right.routeSeq ?? Number.MAX_SAFE_INTEGER;
  return l - r || left.deliveryId.localeCompare(right.deliveryId);
}

/** Uma parada esta RESOLVIDA quando ja saiu do caminho: entregue ou cancelada. */
export function stopResolved(status: DeliveryStatus): boolean {
  return status === 'DELIVERED' || status === 'CANCELLED';
}

/**
 * QUANTO FALTA NESTA PORTA. A conta manda quando existe (e o mesmo numero que
 * a baixa cobra sob trava); sem conta, o total do pedido.
 */
function remainingOf(stop: RunStopInput): number {
  return stop.bill
    ? Math.max(0, stop.bill.totalCents - stop.bill.paidCents)
    : stop.totalCents;
}

/**
 * PAGO ANTES DA PORTA, COMPROVADO. Tres provas valem: a conta existe e esta
 * sem saldo; o `paymentStatus` da entrega diz PREPAID e nao ha conta dizendo
 * o contrario (com conta, quem prova e a conta — um PREPAID com saldo aberto
 * e uma contradicao que vira excecao, nunca dinheiro ignorado); ou e pedido de
 * parceiro pago no aplicativo sem conta aqui. A intencao online do ticket
 * (PIX_ONLINE/CARD_ONLINE) SOZINHA nao prova nada — o cliente pode ter
 * abandonado o pagamento —, entao ela so conta com a conta sem saldo, o que a
 * primeira prova ja cobre.
 */
function prepaidProven(stop: RunStopInput, remaining: number): boolean {
  if (stop.bill) return remaining === 0;
  if (stop.paymentStatus === 'PREPAID') return true;
  if (stop.partnerPrepaid) return true;
  return false;
}

/**
 * A FORMA DE PAGAMENTO DA PORTA, na ordem de quem sabe mais.
 *
 * 1. O motoboy DECLAROU no "Entreguei" (credito x debito, nota diferente).
 * 2. O ticket do pedido publico: a intencao que o cliente escolheu. Cartao na
 *    porta NAO se resolve sozinho — a maquininha e a mesma, o razao nao e
 *    (`CREDIT_MACHINE` x `DEBIT_MACHINE`), e chutar um dos dois faria a
 *    conciliacao da adquirente nao fechar. Fica desconhecido ate a declaracao.
 * 3. A forma gravada na entrega (pedido de balcao/telefone).
 * 4. Nada: desconhecido.
 */
function resolveMethod(stop: RunStopInput): {
  method: RunSettlementMethod | null;
  declared: boolean;
  unknownReason: StopPlan['unknownReason'];
} {
  if (isRunSettlementMethod(stop.courierDeclaredPaymentMethod)) {
    return {
      method: stop.courierDeclaredPaymentMethod,
      declared: true,
      unknownReason: null,
    };
  }
  const intent = stop.ticket?.paymentIntent ?? null;
  if (intent !== null) {
    switch (intent) {
      case 'CASH_ON_DELIVERY':
        return { method: 'CASH', declared: false, unknownReason: null };
      case 'PIX_ON_DELIVERY':
        return { method: 'PIX_EXTERNAL', declared: false, unknownReason: null };
      case 'VOUCHER_ON_DELIVERY':
        return { method: 'VOUCHER', declared: false, unknownReason: null };
      case 'CARD_ON_DELIVERY':
        return {
          method: null,
          declared: false,
          unknownReason: 'CARD_BRAND_UNKNOWN',
        };
      default:
        // PIX_ONLINE/CARD_ONLINE com saldo na conta: o pagamento online nao
        // se confirmou. Nao e dinheiro na porta e nao e pago — e excecao.
        return {
          method: null,
          declared: false,
          unknownReason: 'ONLINE_NOT_CONFIRMED',
        };
    }
  }
  if (isRunSettlementMethod(stop.paymentMethod)) {
    return { method: stop.paymentMethod, declared: false, unknownReason: null };
  }
  return { method: null, declared: false, unknownReason: 'NO_METHOD' };
}

/**
 * A NOTA que o cliente entregou, em dinheiro: o motoboy declarou, ou o ticket
 * combinou ("troco para R$ 100"), ou ninguem disse — e ai a nota e o saldo
 * (sem troco). Uma nota MENOR que o saldo nao e aceita como nota: ela seria
 * um recebimento parcial, que a baixa nao representa; a parcela e travada
 * no saldo e o troco fica zero.
 */
function cashPart(stop: RunStopInput, remaining: number): PlannedPart {
  const declared =
    stop.courierDeclaredTenderedCents ??
    stop.ticket?.cashTenderedCents ??
    remaining;
  const tenderedCents = Math.max(declared, remaining);
  return {
    method: 'CASH',
    amountCents: remaining,
    tenderedCents,
    changeCents: tenderedCents - remaining,
  };
}

function partsFromResolution(
  resolution: StopResolutionInput,
  remaining: number,
): PlannedPart[] | null {
  if (resolution.payments && resolution.payments.length > 0) {
    const parts: PlannedPart[] = [];
    for (const part of resolution.payments) {
      if (!isRunSettlementMethod(part.method)) return null;
      const tendered =
        part.method === 'CASH'
          ? Math.max(part.tenderedCents ?? part.amountCents, part.amountCents)
          : part.amountCents;
      parts.push({
        method: part.method,
        amountCents: part.amountCents,
        tenderedCents: tendered,
        changeCents: tendered - part.amountCents,
      });
    }
    return parts;
  }
  if (resolution.paymentMethod) {
    if (resolution.paymentMethod === 'CASH') {
      const tendered = Math.max(
        resolution.tenderedCents ?? remaining,
        remaining,
      );
      return [
        {
          method: 'CASH',
          amountCents: remaining,
          tenderedCents: tendered,
          changeCents: tendered - remaining,
        },
      ];
    }
    return [
      {
        method: resolution.paymentMethod,
        amountCents: remaining,
        tenderedCents: remaining,
        changeCents: 0,
      },
    ];
  }
  return null;
}

function planStop(
  stop: RunStopInput,
  resolution: StopResolutionInput | undefined,
): StopPlan {
  const base = {
    deliveryId: stop.deliveryId,
    pending: !stopResolved(stop.status),
    parts: [] as PlannedPart[],
    declared: false,
    unknownReason: null,
  };
  if (stop.status === 'CANCELLED') {
    return { ...base, kind: 'CANCELLED', remainingCents: 0 };
  }
  if (stop.settledAt) {
    return { ...base, kind: 'SETTLED', remainingCents: 0 };
  }
  const remaining = remainingOf(stop);
  if (prepaidProven(stop, remaining)) {
    return { ...base, kind: 'PREPAID', remainingCents: 0 };
  }
  if (!stop.bill) {
    // Saldo na porta e nenhuma conta para receber. A baixa unitaria recusa
    // este caso (`DELIVERY_BILL_REQUIRED`) e o recolhimento nao inventa uma
    // conta: fica como excecao nomeada.
    return {
      ...base,
      kind: 'UNKNOWN',
      remainingCents: remaining,
      unknownReason: 'NO_ACCOUNT',
    };
  }
  if (remaining === 0) {
    return { ...base, kind: 'PREPAID', remainingCents: 0 };
  }
  if (resolution) {
    const parts = partsFromResolution(resolution, remaining);
    if (parts) {
      const isCash = parts.every((part) => part.method === 'CASH');
      return {
        ...base,
        kind: isCash ? 'CASH' : 'ELECTRONIC',
        remainingCents: remaining,
        parts,
        declared: true,
      };
    }
  }
  const resolved = resolveMethod(stop);
  if (resolved.method === null) {
    return {
      ...base,
      kind: 'UNKNOWN',
      remainingCents: remaining,
      unknownReason: resolved.unknownReason,
    };
  }
  if (resolved.method === 'CASH') {
    return {
      ...base,
      kind: 'CASH',
      remainingCents: remaining,
      parts: [cashPart(stop, remaining)],
      declared: resolved.declared,
    };
  }
  return {
    ...base,
    kind: 'ELECTRONIC',
    remainingCents: remaining,
    parts: [
      {
        method: resolved.method,
        amountCents: remaining,
        tenderedCents: remaining,
        changeCents: 0,
      },
    ],
    declared: resolved.declared,
  };
}

/**
 * O HASH DAS ENTRADAS. Por parada, ordenado por id para a ordem da consulta
 * nao mudar o hash; datas em ISO. `resolutions` NAO entram: a versao e do que
 * o operador VIU, e a resolucao e o que ele decidiu sobre isso.
 */
export function summaryVersionOf(
  stops: readonly RunStopInput[],
  run: Pick<
    RunHeadInput,
    'changeFundCents' | 'collectedAt' | 'settlementPendingReason'
  >,
): string {
  const canonical = {
    v: 1,
    changeFundCents: run.changeFundCents,
    collectedAt: run.collectedAt?.toISOString() ?? null,
    settlementPendingReason: run.settlementPendingReason,
    stops: [...stops]
      .sort((a, b) => a.deliveryId.localeCompare(b.deliveryId))
      .map((stop) => [
        stop.deliveryId,
        stop.status,
        stop.settledAt?.toISOString() ?? null,
        stop.paymentStatus,
        stop.paymentMethod,
        stop.totalCents,
        stop.bill ? [stop.bill.totalCents, stop.bill.paidCents] : null,
        stop.courierDeclaredPaymentMethod,
        stop.courierDeclaredTenderedCents,
        stop.ticket
          ? [stop.ticket.paymentIntent, stop.ticket.cashTenderedCents]
          : null,
        stop.requiresCode,
        stop.partnerPrepaid,
        stop.amountReceivedCents,
        stop.changeCents,
      ]),
  };
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

/**
 * O BLOCO `collect` DO CONTRATO, mais o plano por parada que o comando usa.
 *
 * O exemplo que fixa a regra (spec obrigatorio): fundo 30, parada A em
 * dinheiro 70 com nota 100 (troco 30), parada B 50 paga online →
 * `expectedCashCents` 10000, `cashSalesCents` 7000, `changeFundCents` 3000,
 * `prepaidCents` 5000. A especie esperada e a receita em dinheiro MAIS o
 * fundo: o troco de 30 que o motoboy deu saiu do fundo, e a nota de 100 que
 * ele recebeu devolve os dois — nunca se conta o troco como receita.
 */
export function buildCollectSummary(
  stops: readonly RunStopInput[],
  run: Pick<
    RunHeadInput,
    'changeFundCents' | 'collectedAt' | 'settlementPendingReason'
  >,
  options: { resolutions?: readonly StopResolutionInput[] } = {},
): CollectSummary {
  const byId = new Map(
    (options.resolutions ?? []).map((item) => [item.deliveryId, item]),
  );
  const ordered = [...stops].sort(compareRunStops);
  const plan = ordered.map((stop) => planStop(stop, byId.get(stop.deliveryId)));

  const blockers: CollectBlocker[] = [];
  const electronic: DeliveryRunCollectBlock['electronic'] = [];
  const unknown: DeliveryRunCollectBlock['unknown'] = [];
  let cashSalesCents = 0;
  let prepaidCents = 0;
  let alreadySettledCents = 0;

  for (const [index, item] of plan.entries()) {
    const stop = ordered[index];
    if (!stopResolved(stop.status)) {
      blockers.push({
        code: 'STOP_PENDING',
        deliveryId: stop.deliveryId,
        message: 'Parada ainda em rota: aguarde a entrega ou o cancelamento.',
      });
    } else if (stop.status === 'DELIVERED' && stop.requiresCode) {
      blockers.push({
        code: 'CODE_PENDING',
        deliveryId: stop.deliveryId,
        message:
          'Parada entregue com o código da porta ainda não conferido: confira ou libere antes de recolher.',
      });
    }
    switch (item.kind) {
      case 'SETTLED':
        alreadySettledCents += stop.amountReceivedCents ?? 0;
        break;
      case 'PREPAID':
        prepaidCents += stop.bill ? stop.bill.paidCents : stop.totalCents;
        break;
      case 'CASH':
      case 'ELECTRONIC':
        for (const part of item.parts) {
          if (part.method === 'CASH') {
            cashSalesCents += part.amountCents;
          } else {
            electronic.push({
              deliveryId: stop.deliveryId,
              method: part.method,
              cents: part.amountCents,
              declared: item.declared,
            });
          }
        }
        break;
      case 'UNKNOWN':
        unknown.push({
          deliveryId: stop.deliveryId,
          remainingCents: item.remainingCents,
        });
        blockers.push({
          code: 'PAYMENT_UNKNOWN',
          deliveryId: stop.deliveryId,
          message:
            item.unknownReason === 'NO_ACCOUNT'
              ? 'Parada com valor a receber e sem conta vinculada: não há onde registrar o recebimento.'
              : item.unknownReason === 'CARD_BRAND_UNKNOWN'
                ? 'Cartão na porta sem dizer se foi crédito ou débito: informe a forma no recolhimento.'
                : item.unknownReason === 'ONLINE_NOT_CONFIRMED'
                  ? 'Pagamento online não confirmado e saldo em aberto: informe como o cliente pagou.'
                  : 'Forma de pagamento desconhecida: informe como o cliente pagou.',
        });
        break;
      case 'CANCELLED':
        break;
    }
  }

  const alreadyCollected =
    run.collectedAt !== null && run.settlementPendingReason === null;
  if (alreadyCollected) {
    blockers.push({
      code: 'ALREADY_COLLECTED',
      message: 'Esta corrida já foi recolhida.',
    });
  }

  const changeFundCents = run.changeFundCents ?? 0;
  const collect: DeliveryRunCollectBlock = {
    // Elegivel = toda parada resolvida e ainda nao recolhida. A forma
    // desconhecida NAO tira a elegibilidade: e a excecao que o proprio
    // recolhimento resolve, com `resolutions`; sem resolver, o comando recusa.
    eligible: !blockers.some(
      (blocker) =>
        blocker.code === 'STOP_PENDING' ||
        blocker.code === 'CODE_PENDING' ||
        blocker.code === 'ALREADY_COLLECTED',
    ),
    blockers,
    expectedCashCents:
      unknown.length > 0 ? null : cashSalesCents + changeFundCents,
    cashSalesCents,
    changeFundCents,
    electronic,
    prepaidCents,
    alreadySettledCents,
    unknown,
    summaryVersion: summaryVersionOf(stops, run),
  };
  return { collect, plan };
}

/**
 * A FASE DA CORRIDA, derivada. `CLOSED` vence tudo; `ON_ROUTE` enquanto ha
 * parada despachada; `AT_STORE` quando alguem registrou a presenca (o
 * operador ou o relato do motoboy) ou o recolhimento ja aconteceu, mesmo com
 * acerto pendente (o motoboy esta na loja; o que falta e o caixa);
 * `RETURNING` quando tudo foi resolvido e ninguem o viu ainda.
 */
export function deriveRunPhase(
  run: Pick<
    RunHeadInput,
    'closedAt' | 'returnedAt' | 'courierReportedReturnAt' | 'collectedAt'
  >,
  stops: readonly Pick<RunStopInput, 'status'>[],
): DeliveryRunPhase {
  if (run.closedAt) return 'CLOSED';
  if (stops.some((stop) => stop.status === 'DISPATCHED')) return 'ON_ROUTE';
  if (run.returnedAt || run.courierReportedReturnAt || run.collectedAt) {
    return 'AT_STORE';
  }
  return 'RETURNING';
}

/** A chave de um grupo legado (linhas sem `runId`): `legacy:<courier>@<iso>`. */
export function legacyRunKey(courierId: string, dispatchedAt: Date): string {
  return `legacy:${courierId}@${dispatchedAt.toISOString()}`;
}

export type ParsedRunKey =
  | { kind: 'PERSISTED'; runId: string }
  | { kind: 'LEGACY'; courierId: string; dispatchedAt: Date };

const LEGACY_KEY_PATTERN =
  /^legacy:([^@\s]{1,100})@(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)$/u;

/** Devolve `null` para uma chave que nao e id nem grupo legado bem formado. */
export function parseRunKey(raw: string): ParsedRunKey | null {
  const key = raw.trim();
  if (key.length === 0 || key.length > 200) return null;
  if (key.startsWith('legacy:')) {
    const match = LEGACY_KEY_PATTERN.exec(key);
    if (!match) return null;
    const dispatchedAt = new Date(match[2]);
    if (!Number.isFinite(dispatchedAt.getTime())) return null;
    return { kind: 'LEGACY', courierId: match[1], dispatchedAt };
  }
  if (!/^[A-Za-z0-9_-]{1,100}$/u.test(key)) return null;
  return { kind: 'PERSISTED', runId: key };
}

function latest(values: readonly (Date | null)[]): Date | null {
  let best: Date | null = null;
  for (const value of values) {
    if (value && (!best || value.getTime() > best.getTime())) best = value;
  }
  return best;
}

/**
 * O DTO DA CORRIDA, para o painel e para a leitura por id.
 *
 * Na corrida PERSISTIDA os fatos da corrida vem da linha dela; o que ela nao
 * tem (a previsao de volta, que o portal grava na ULTIMA parada) cai para as
 * paradas. No grupo LEGADO nao ha linha: tudo e derivado das paradas, com a
 * regra de `readReturnState` — o relato e a presenca so falam pela corrida
 * quando TODA parada entregue os tem; o mais recente vale.
 */
export function buildDeliveryRunDto(
  head: RunHeadInput,
  stops: readonly RunStopInput[],
): DeliveryRunDto {
  const ordered = [...stops].sort(compareRunStops);
  const delivered = ordered.filter((stop) => stop.status === 'DELIVERED');
  const allDeliveredHave = (pick: (stop: RunStopInput) => Date | null) =>
    delivered.length > 0 && delivered.every((stop) => pick(stop) !== null)
      ? latest(delivered.map(pick))
      : null;
  const { collect } = buildCollectSummary(ordered, head);
  // Os carimbos que o DTO publica sao os MESMOS que decidem a fase: no grupo
  // legado a cabeca e sintetica (tudo nulo) e o relato/a presenca vem das
  // paradas — derivar a fase da cabeca crua devolvia RETURNING para uma corrida
  // cujo motoboy ja disse que voltou (assimetria apontada pelo benchmark,
  // 26/09/2026).
  const courierReportedReturnAt =
    head.courierReportedReturnAt ??
    allDeliveredHave((stop) => stop.courierReportedReturnAt);
  const returnedAt =
    head.returnedAt ?? allDeliveredHave((stop) => stop.returnedAt);
  return {
    id: head.id ?? legacyRunKey(head.courierId, head.dispatchedAt),
    legacy: head.id === null,
    version: head.version,
    courierId: head.courierId,
    dispatchedAt: head.dispatchedAt.toISOString(),
    stopIds: ordered.map((stop) => stop.deliveryId),
    changeFundCents: head.changeFundCents,
    returnDueAt:
      (
        head.returnDueAt ?? latest(ordered.map((stop) => stop.returnDueAt))
      )?.toISOString() ?? null,
    courierReportedReturnAt: courierReportedReturnAt?.toISOString() ?? null,
    returnedAt: returnedAt?.toISOString() ?? null,
    collectedAt: head.collectedAt?.toISOString() ?? null,
    collectionReceiptId: head.collectionReceiptId,
    settlementPendingReason: head.settlementPendingReason,
    closedAt: head.closedAt?.toISOString() ?? null,
    phase: deriveRunPhase(
      { ...head, courierReportedReturnAt, returnedAt },
      ordered,
    ),
    collect,
  };
}

/** Um grupo legado nao tem linha: a cabeca e sintetica, versao zero. */
export function legacyRunHead(
  courierId: string,
  dispatchedAt: Date,
): RunHeadInput {
  return {
    id: null,
    version: 0,
    courierId,
    dispatchedAt,
    changeFundCents: null,
    returnDueAt: null,
    courierReportedReturnAt: null,
    returnedAt: null,
    collectedAt: null,
    collectionReceiptId: null,
    settlementPendingReason: null,
    closedAt: null,
  };
}

// ---------------------------------------------------------------------------
// A PROJECAO que alimenta o resumo — um objeto, sem I/O, para as tres leituras
// (painel, corrida por id, comando) pedirem ao banco exatamente as mesmas
// colunas. Nada de nome, telefone ou endereco: o resumo nao precisa deles.
// ---------------------------------------------------------------------------

export const RUN_STOP_SELECT = {
  id: true,
  orderId: true,
  code: true,
  version: true,
  routeSeq: true,
  status: true,
  courierId: true,
  runId: true,
  dispatchedAt: true,
  settledAt: true,
  returnedAt: true,
  courierReportedReturnAt: true,
  returnDueAt: true,
  paymentStatus: true,
  paymentMethod: true,
  totalCents: true,
  amountReceivedCents: true,
  changeCents: true,
  courierDeclaredPaymentMethod: true,
  courierDeclaredTenderedCents: true,
  courierDeclaredAt: true,
  // O ESTADO do codigo da porta, nunca exibido: vira `requiresCode`.
  deliveryCode: true,
  deliveryCodeVerifiedAt: true,
  deliveryCodeWaivedAt: true,
  distanceMeters: true,
  returnDistanceMeters: true,
  order: {
    select: {
      origin: true,
      bill: { select: { id: true, totalCents: true, paidCents: true } },
      channelLink: { select: { prepaid: true } },
    },
  },
} satisfies Prisma.DeliveryOrderSelect;

export const RUN_HEAD_SELECT = {
  id: true,
  tenantId: true,
  branchId: true,
  courierId: true,
  version: true,
  dispatchedAt: true,
  dispatchedBy: true,
  changeFundCents: true,
  returnDueAt: true,
  courierReportedReturnAt: true,
  returnedAt: true,
  returnedBy: true,
  returnSource: true,
  collectedAt: true,
  collectedBy: true,
  collectedCashCents: true,
  collectionSummary: true,
  collectionReceiptId: true,
  settlementPendingReason: true,
  closedAt: true,
} satisfies Prisma.DeliveryRunSelect;

/** A linha da parada como as projecoes acima a devolvem (campos opcionais nas antigas). */
export type RunStopRow = {
  id: string;
  routeSeq: number | null;
  status: DeliveryStatus;
  settledAt: Date | null;
  returnedAt: Date | null;
  courierReportedReturnAt?: Date | null;
  returnDueAt?: Date | null;
  paymentStatus: string;
  paymentMethod: PaymentMethod | null;
  totalCents: number;
  amountReceivedCents: number | null;
  changeCents: number;
  courierDeclaredPaymentMethod?: PaymentMethod | null;
  courierDeclaredTenderedCents?: number | null;
  deliveryCode?: string | null;
  deliveryCodeVerifiedAt?: Date | null;
  deliveryCodeWaivedAt?: Date | null;
  order?: {
    origin?: OrderOrigin;
    bill: { totalCents: number; paidCents: number } | null;
    /** `prepaid` e `Boolean?` no schema: nulo = o parceiro nao informou. */
    channelLink?: { prepaid: boolean | null } | null;
  } | null;
};

export type RunTicketRow = {
  paymentIntent: PublicOrderPaymentIntent | null;
  cashTenderedCents: number | null;
};

/** A parada do banco vira a entrada do resumo. */
export function toRunStopInput(
  row: RunStopRow,
  ticket: RunTicketRow | null | undefined,
): RunStopInput {
  const bill = row.order?.bill
    ? {
        totalCents: row.order.bill.totalCents,
        paidCents: row.order.bill.paidCents,
      }
    : null;
  return {
    deliveryId: row.id,
    routeSeq: row.routeSeq,
    status: row.status,
    settledAt: row.settledAt,
    returnedAt: row.returnedAt,
    courierReportedReturnAt: row.courierReportedReturnAt ?? null,
    returnDueAt: row.returnDueAt ?? null,
    paymentStatus: row.paymentStatus,
    paymentMethod: row.paymentMethod,
    totalCents: row.totalCents,
    amountReceivedCents: row.amountReceivedCents,
    changeCents: row.changeCents,
    courierDeclaredPaymentMethod: row.courierDeclaredPaymentMethod ?? null,
    courierDeclaredTenderedCents: row.courierDeclaredTenderedCents ?? null,
    bill,
    ticket: ticket
      ? {
          paymentIntent: ticket.paymentIntent,
          cashTenderedCents: ticket.cashTenderedCents ?? null,
        }
      : null,
    requiresCode: codigoPendente(row),
    // O MESMO predicado de `settlePartnerPaidDelivery`: pedido do iFood, pago
    // no aplicativo, sem conta aqui. Com conta, quem prova e a conta.
    partnerPrepaid:
      bill === null &&
      row.order?.origin === 'IFOOD' &&
      row.order?.channelLink?.prepaid === true,
  };
}
