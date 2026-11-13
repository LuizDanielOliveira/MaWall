import { createHash } from 'node:crypto';
import type {
  DeliveryStatus,
  OrderOrigin,
  PaymentMethod,
  Prisma,
  PublicOrderPaymentIntent,
} from '@prisma/client';
import { codigoPendente } from './delivery-door-code';
import type { DeliveryRunPlanDto } from './run-progress-reader';
import type { RunProgress } from './run-progress';
import {
  COLLECT_SUMMARY_VERSION_V2,
  type CollectCustodyLine,
  type CollectGoodsReturnLine,
  type CollectIncidentOpenLine,
  type CollectNotReceivedLine,
  type CollectPartialLine,
  type CollectResolutionOutcome,
  type RunStopDeclarationInput,
} from './delivery-run-collect-plan';
import {
  ACTIVE_INCIDENT_STATUSES,
  PAYMENT_INCIDENT_KINDS,
} from './delivery-incident';
import {
  isDoorPaymentOutcome,
  isDoorPaymentReasonCode,
  readDoorPaymentParts,
  type DoorPaymentPart,
} from './door-payment';
import {
  declarationOfAttempt,
  LATEST_DOOR_DECLARATION,
} from './door-payment-read';
import { isChannelOrderOrigin } from '../orders/channel-origin';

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
  | 'STOP_PENDING'
  | 'CODE_PENDING'
  | 'ALREADY_COLLECTED'
  | 'PAYMENT_UNKNOWN'
  /**
   * Parada DESPACHADA com ocorrencia aberta que nao e de pagamento, sem
   * decisao do operador (Entregas V3 4.5, §1.6). O motoboy pode ter voltado
   * com a comida antes de a loja responder; o proprio Recolher resolve, com
   * `outcome: 'GOODS_RETURNED'` na resolucao da parada.
   */
  | 'INCIDENT_OPEN';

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
  /**
   * As paradas que o sistema NAO sabe fechar. `reason` e o mesmo
   * `unknownReason` do plano, para a tela dizer POR QUE em vez de calar;
   * `declaredTenderedCents` e a nota que o motoboy declarou quando a razao e
   * `UNDERPAID_DECLARED` (26/09/2026) — o operador precisa ver o numero que
   * foi dito para decidir o que aconteceu na porta.
   */
  unknown: Array<{
    deliveryId: string;
    remainingCents: number;
    reason: StopUnknownReason;
    declaredTenderedCents: number | null;
  }>;
  /**
   * A CUSTODIA (Entregas V3 4.4, D3): dinheiro que o motoboy recebeu na porta
   * e que a conta NAO deve mais — um pagamento online chegou depois. Entra na
   * especie esperada (esta na mao dele) e NUNCA na venda: `expectedCashCents`
   * = `cashSalesCents` + `changeFundCents` + `custodyCents`, os tres
   * informados separados. `incidentId` e nulo no plano; o comando o preenche.
   */
  custodyCents: number;
  custody: CollectCustodyLine[];
  /**
   * RECEBIDO EM PARTE NA PORTA (Entregas V3 4.5, PAY03): o que foi recebido
   * entra no razao (a especie soma a parte em dinheiro), a conta fica aberta
   * pelo resto e a parada nao ganha `settledAt`. Nada de desconto nem de
   * receita inventada pela diferenca.
   */
  partial: CollectPartialLine[];
  /** Nada recebido nesta porta: a do motoboy (declaracao) ou a do operador. */
  notReceived: CollectNotReceivedLine[];
  /** A mercadoria que volta para a loja (tentativa encerrada, §2.3). */
  goodsToReturn: CollectGoodsReturnLine[];
  /**
   * As paradas do bloqueio `INCIDENT_OPEN`, com o dinheiro que cada uma soma
   * no esperado (Entregas V3 4.8): o que sai do botao quando o operador
   * marca "Mercadoria voltou". Ver `CollectIncidentOpenLine`.
   */
  incidentOpen: CollectIncidentOpenLine[];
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
  /**
   * O PLANO EM VIGOR e a REFERENCIA OPERACIONAL (Entregas V3 5.3). Opcionais:
   * o grupo legado nao tem plano gravado, e o painel antigo nao os le. O mapa
   * trata a ausencia de `progress` como "sem moto".
   */
  plan?: DeliveryRunPlanDto;
  progress?: RunProgress;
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
  /**
   * A DECLARACAO DA PORTA (Entregas V3 4.3): a revisao mais recente da
   * tentativa ATUAL, ou nula. Quando existe, e ela que o plano le primeiro —
   * as colunas legadas `courierDeclared*` so valem sem ela. Ausente = nula
   * (entradas montadas antes do 4.3).
   */
  declaration?: RunStopDeclarationInput | null;
  /**
   * A TENTATIVA ENCERRADA PELA LOJA (Entregas V3 4.5, §2.3): a parada segue
   * DISPATCHED (a comida esta na moto) e o Recolher a recebe de volta
   * (`GOODS_RETURN`). Ausente = nula.
   */
  attemptEndedAt?: Date | null;
  /** As ocorrencias ATIVAS da tentativa atual. Ausente = nenhuma. */
  openIncidents?: ReadonlyArray<{ id: string; kind: string; status: string }>;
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

/**
 * O que o operador decidiu sobre uma parada cuja forma o sistema nao sabia.
 *
 * `kind: 'NOT_RECEIVED'` (26/09/2026) e a decisao "nada foi recebido nesta
 * porta": o motoboy entregou e nao cobrou (pagamento online que nao se
 * confirmou, cliente que nao pagou). A parada fica ENTREGUE e SEM `settledAt`,
 * sem pagamento inventado, e a corrida fica pendente por ela
 * (`STOP_NOT_RECEIVED`). No fio, o DTO nao tem `kind`: a resolucao que nomeia a
 * parada e NAO traz forma nenhuma (`paymentMethod` e `payments` ausentes) e
 * lida como esta decisao — ver `DeliveryRunService.executeCollect`.
 */
export type StopResolutionInput = {
  deliveryId: string;
  kind?: 'NOT_RECEIVED';
  /**
   * O `outcome` EXPLICITO da resolucao (Entregas V3 4.5): `GOODS_RETURNED` =
   * a comida voltou com o motoboy e a parada vai para uma nova tentativa;
   * `NOT_RECEIVED` = o mesmo `kind` acima, dito por extenso.
   */
  outcome?: CollectResolutionOutcome;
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
  | 'UNKNOWN'
  /**
   * O operador DECLAROU que nada foi recebido nesta porta (26/09/2026). Nao e
   * dinheiro, nao e pre-pago: a parada continua devendo, sem `settledAt`.
   */
  | 'NOT_RECEIVED'
  /**
   * PAGO DUAS VEZES (Entregas V3 4.4, PAY07, D3): o motoboy declarou dinheiro
   * recebido na porta e a conta ja nao deve tudo isso — um pagamento online
   * chegou no meio. O que a conta ainda deve e baixado com as partes da porta
   * (eletronico primeiro, porque ja esta na adquirente e nao vira nota na
   * gaveta); o dinheiro que sobra vai para a CUSTODIA (`CashMovement` IN que
   * nao e receita) e a ocorrencia `PAYMENT_CONFLICT` leva o caso ao
   * financeiro. Os dois fatos ficam: a declaracao e o pagamento online.
   */
  | 'DOUBLE_PAID'
  /**
   * A MERCADORIA VOLTA (Entregas V3 4.5, §2.3): despachada com a tentativa
   * encerrada pela loja — ou com ocorrencia aberta e o operador dizendo
   * `GOODS_RETURNED`. Nenhum dinheiro, nenhum estoque: o Recolher recebe a
   * comida e a parada volta para a fila como nova tentativa.
   */
  | 'GOODS_RETURN'
  /**
   * RECEBIDO EM PARTE (Entregas V3 4.5, PAY03): as partes ditas entram no
   * razao, a conta fica PARTIALLY_PAID e a parada continua sem `settledAt`.
   */
  | 'PARTIAL';

/**
 * Por que uma parada e `UNKNOWN`. `UNDERPAID_DECLARED` (26/09/2026): o motoboy
 * declarou em dinheiro uma nota MENOR que o saldo — a baixa nao representa
 * recebimento parcial, e elevar a nota ao saldo em silencio esconderia o que
 * ele disse. Fica como excecao ate o operador dizer o que aconteceu.
 */
export type StopUnknownReason =
  | 'NO_METHOD'
  | 'CARD_BRAND_UNKNOWN'
  | 'ONLINE_NOT_CONFIRMED'
  | 'NO_ACCOUNT'
  | 'UNDERPAID_DECLARED'
  | null;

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
  /**
   * Por que `UNKNOWN`, para a tela dizer em vez de calar. Numa parada
   * `NOT_RECEIVED` guarda o que o SISTEMA diria dela (a razao que levou o
   * operador a decidir), ou nulo quando o sistema tinha uma forma.
   */
  unknownReason: StopUnknownReason;
  /**
   * A nota DECLARADA em dinheiro, crua, ou nulo: a do motoboy no portal, ou a
   * da resolucao do operador quando ela e que veio curta. E o numero dito —
   * nunca ajustado ao saldo. Quando ela e menor que o saldo, a parada e
   * `UNKNOWN`/`UNDERPAID_DECLARED` e a tela mostra os dois numeros.
   */
  declaredTenderedCents: number | null;
  /**
   * O dinheiro da porta que a conta nao deve mais (so em `DOUBLE_PAID`; zero
   * nos outros): vai para a custodia, nunca para a venda.
   */
  custodyCents: number;
  /**
   * A parte ELETRONICA declarada que a conta nao deve mais (so em
   * `DOUBLE_PAID`): esta na adquirente, nao na gaveta. Nao entra em especie
   * nenhuma; e o numero que a ocorrencia de conflito leva ao financeiro.
   */
  electronicExcessCents: number;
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
 * FORA DA RUA PARA O RECOLHIMENTO (Entregas V3 4.5, §2.3): entregue,
 * cancelada ou com a tentativa encerrada pela loja — a comida volta com o
 * motoboy e o Recolher a recebe (`GOODS_RETURN`). A tentativa encerrada nao e
 * "entregue": o status continua DISPATCHED ate a comida chegar.
 */
export function stopOutOfRoute(
  stop: Pick<RunStopInput, 'status'> & { attemptEndedAt?: Date | null },
): boolean {
  return (
    stopResolved(stop.status) ||
    (stop.status === 'DISPATCHED' && (stop.attemptEndedAt ?? null) !== null)
  );
}

const ACTIVE_STATUSES: readonly string[] = ACTIVE_INCIDENT_STATUSES;
const PAYMENT_KINDS: readonly string[] = PAYMENT_INCIDENT_KINDS;

/**
 * A OCORRENCIA ABERTA QUE SEGURA A PARADA NA RUA (4.5): ativa, desta
 * tentativa, e que nao e de pagamento. As de pagamento sao dinheiro, nao
 * mercadoria: nao seguram o Recolher.
 */
export function openGoodsIncidentIds(
  stop: Pick<RunStopInput, 'openIncidents'>,
): string[] {
  return (stop.openIncidents ?? [])
    .filter(
      (incident) =>
        ACTIVE_STATUSES.includes(incident.status) &&
        !PAYMENT_KINDS.includes(incident.kind),
    )
    .map((incident) => incident.id);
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
 * (sem troco).
 *
 * A nota DECLARADA menor que o saldo nao chega aqui: `planStop` a transforma
 * em `UNKNOWN`/`UNDERPAID_DECLARED` (26/09/2026) — ate entao ela era elevada
 * ao saldo em silencio e a declaracao real sumia do plano. A nota COMBINADA no
 * pedido menor que o saldo continua travada no saldo: ela foi validada contra
 * o total no ato do pedido, e so fica menor se a conta cresceu depois — um
 * caso em que o ticket nao e testemunha de nada, e o saldo e o que se cobra.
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

/**
 * As parcelas da RESOLUCAO do operador, ou o motivo de nao aceita-la.
 *
 * `null` = a resolucao nao traz forma (nao e desta funcao decidir; ver
 * `NOT_RECEIVED` em `planStop`). `{ underpaid }` = a nota em dinheiro e menor
 * que o valor a receber: a baixa recusaria (`settlementParts`), e elevar aqui
 * em silencio faria o recolhimento gravar um recebimento que ninguem declarou.
 * A tela ja impede isso (`resolutionsReady`); o servidor nao confia na tela.
 */
function partsFromResolution(
  resolution: StopResolutionInput,
  remaining: number,
): PlannedPart[] | { underpaid: number } | null {
  if (resolution.payments && resolution.payments.length > 0) {
    const parts: PlannedPart[] = [];
    for (const part of resolution.payments) {
      if (!isRunSettlementMethod(part.method)) return null;
      const tendered =
        part.method === 'CASH'
          ? (part.tenderedCents ?? part.amountCents)
          : part.amountCents;
      if (tendered < part.amountCents) return { underpaid: tendered };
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
      const tendered = resolution.tenderedCents ?? remaining;
      if (tendered < remaining) return { underpaid: tendered };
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

/**
 * O DINHEIRO QUE A PORTA DECLAROU E QUE O RAZAO AINDA NAO TEM: as partes de
 * uma declaracao `RECEIVED`/`PARTIAL` da tentativa atual. Nulo sem declaracao,
 * sem parte recebida, ou quando o recolhimento ja gravou essas partes
 * (`PARTIAL_AT_DOOR`, Entregas V3 4.5) — dinheiro ja registrado nao se registra
 * de novo nem vira custodia.
 */
function unrecordedDoorParts(stop: RunStopInput): DoorPaymentPart[] | null {
  const declaration = stop.declaration ?? null;
  if (!declaration) return null;
  if (declaration.outcome !== 'RECEIVED' && declaration.outcome !== 'PARTIAL') {
    return null;
  }
  if (declaration.receivedCents <= 0 || declaration.parts.length === 0) {
    return null;
  }
  if (stop.paymentStatus === 'PARTIAL_AT_DOOR') return null;
  return declaration.parts;
}

/**
 * A PARTILHA DO QUE A PORTA RECEBEU A MAIS (Entregas V3 4.4, D3). O que a conta
 * ainda deve (`remaining`) e coberto primeiro pelas partes ELETRONICAS — elas ja
 * estao na adquirente, nao existem na gaveta para virar custodia — e depois
 * pelo dinheiro. O dinheiro que sobra e CUSTODIA; o eletronico que sobra e
 * excesso na adquirente, que so a ocorrencia de conflito leva ao financeiro.
 *
 * O troco da nota fica inteiro na parte baixada em dinheiro (a nota que o
 * cliente deu menos o que foi para a custodia): `nota - valor` continua sendo o
 * troco que saiu do fundo. Sem parte em dinheiro baixada, o troco ja saiu do
 * fundo e a nota o devolveu — a especie fecha do mesmo jeito.
 */
export function allocateDoorParts(
  parts: readonly DoorPaymentPart[],
  remaining: number,
): {
  settle: PlannedPart[];
  custodyCents: number;
  electronicExcessCents: number;
} {
  let left = Math.max(0, remaining);
  const settle: PlannedPart[] = [];
  let electronicExcessCents = 0;
  for (const part of parts) {
    if (part.method === 'CASH') continue;
    const taken = Math.min(part.amountCents, left);
    left -= taken;
    electronicExcessCents += part.amountCents - taken;
    if (taken > 0) {
      settle.push({
        method: part.method,
        amountCents: taken,
        tenderedCents: taken,
        changeCents: 0,
      });
    }
  }
  let custodyCents = 0;
  for (const part of parts) {
    if (part.method !== 'CASH') continue;
    const taken = Math.min(part.amountCents, left);
    left -= taken;
    custodyCents += part.amountCents - taken;
    if (taken > 0) {
      const changeCents =
        part.tenderedCents === null ? 0 : part.tenderedCents - part.amountCents;
      settle.push({
        method: 'CASH',
        amountCents: taken,
        tenderedCents: taken + changeCents,
        changeCents,
      });
    }
  }
  return { settle, custodyCents, electronicExcessCents };
}

function planStop(
  stop: RunStopInput,
  resolution: StopResolutionInput | undefined,
): StopPlan {
  const goodsReturned =
    stop.status === 'DISPATCHED' &&
    ((stop.attemptEndedAt ?? null) !== null ||
      (resolution?.outcome === 'GOODS_RETURNED' &&
        openGoodsIncidentIds(stop).length > 0));
  const base = {
    deliveryId: stop.deliveryId,
    pending: !stopOutOfRoute(stop) && !goodsReturned,
    parts: [] as PlannedPart[],
    declared: false,
    unknownReason: null,
    declaredTenderedCents: stop.courierDeclaredTenderedCents,
    custodyCents: 0,
    electronicExcessCents: 0,
  };
  if (stop.status === 'CANCELLED') {
    return { ...base, kind: 'CANCELLED', remainingCents: 0 };
  }
  if (stop.settledAt) {
    return { ...base, kind: 'SETTLED', remainingCents: 0 };
  }
  if (goodsReturned) {
    // A comida volta: nada se cobra e nada se baixa (§2.3). O que a conta
    // deve continua na conta; a proxima tentativa e outra saida.
    return { ...base, kind: 'GOODS_RETURN', remainingCents: 0 };
  }
  const remaining = remainingOf(stop);
  if (prepaidProven(stop, remaining)) {
    /*
     * PAGO ANTES DA PORTA E RECEBIDO NA PORTA (Entregas V3 4.4, PAY07). A
     * prova de pagamento vence o que o motoboy vai receber, mas nao apaga o
     * que ele disse que recebeu: o dinheiro declarado vai inteiro para a
     * custodia. Vem ANTES da resolucao do operador — a conta ja esta paga, e
     * nenhuma forma escolhida no recolhimento pode transformar esse dinheiro
     * em venda.
     */
    const doorParts = unrecordedDoorParts(stop);
    if (doorParts) return doublePaid(base, stop, doorParts, 0);
    return { ...base, kind: 'PREPAID', remainingCents: 0 };
  }
  const resolved = resolveMethod(stop);
  if (
    resolution?.kind === 'NOT_RECEIVED' ||
    resolution?.outcome === 'NOT_RECEIVED'
  ) {
    // O operador declarou que nada foi recebido nesta porta. Vale com ou sem
    // conta: nao ha o que registrar, e a parada continua devendo. A razao que
    // o sistema tinha fica guardada para a trilha dizer o que levou a decisao.
    return {
      ...base,
      kind: 'NOT_RECEIVED',
      remainingCents: remaining,
      declared: true,
      unknownReason: stop.bill ? resolved.unknownReason : 'NO_ACCOUNT',
    };
  }
  const declaration = stop.declaration ?? null;
  if (declaration?.outcome === 'NOT_RECEIVED' && !resolution) {
    /*
     * O MOTOBOY DECLAROU que nada foi recebido na porta (Entregas V3 4.3,
     * PAY04): o mesmo `NOT_RECEIVED` da decisao do operador, AUTOMATICO — sem
     * resolucao nenhuma. Nada e registrado, a parada continua devendo e a
     * corrida fica pendente por ela. A resolucao do operador, quando vem,
     * continua vencendo (D2).
     */
    return {
      ...base,
      kind: 'NOT_RECEIVED',
      remainingCents: remaining,
      declared: true,
      unknownReason: stop.bill ? null : 'NO_ACCOUNT',
    };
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
    if (parts && 'underpaid' in parts) {
      return {
        ...base,
        kind: 'UNKNOWN',
        remainingCents: remaining,
        unknownReason: 'UNDERPAID_DECLARED',
        declaredTenderedCents: parts.underpaid,
      };
    }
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
  if (declaration) {
    return planFromDeclaration(base, stop, declaration, remaining);
  }
  if (resolved.method === null) {
    return {
      ...base,
      kind: 'UNKNOWN',
      remainingCents: remaining,
      unknownReason: resolved.unknownReason,
    };
  }
  if (resolved.method === 'CASH') {
    if (
      stop.courierDeclaredTenderedCents !== null &&
      stop.courierDeclaredTenderedCents < remaining
    ) {
      // A nota declarada nao cobre o saldo: recebimento parcial, que a baixa
      // nao representa. Nao se eleva ao saldo — o operador decide (a conta
      // esta certa? o motoboy errou a nota? faltou dinheiro na porta?).
      return {
        ...base,
        kind: 'UNKNOWN',
        remainingCents: remaining,
        unknownReason: 'UNDERPAID_DECLARED',
      };
    }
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
 * O PLANO `DOUBLE_PAID` (Entregas V3 4.4): a partilha de `allocateDoorParts`
 * sobre o que a conta ainda deve. `remainingCents` zero = a conta ja estava
 * paga: a baixa e a do pre-pago e todo o dinheiro vai para a custodia.
 */
function doublePaid(
  base: Omit<StopPlan, 'kind' | 'remainingCents'>,
  stop: RunStopInput,
  parts: readonly DoorPaymentPart[],
  remaining: number,
): StopPlan {
  const allocation = allocateDoorParts(parts, remaining);
  return {
    ...base,
    kind: 'DOUBLE_PAID',
    remainingCents: remaining,
    parts: allocation.settle,
    declared: true,
    declaredTenderedCents:
      stop.declaration?.cashTenderedCents ?? base.declaredTenderedCents,
    custodyCents: allocation.custodyCents,
    electronicExcessCents: allocation.electronicExcessCents,
  };
}

/**
 * O PLANO DA DECLARACAO DA PORTA (Entregas V3 4.3, custodia no 4.4), quando o
 * operador nao resolveu a parada e ha saldo com conta:
 *
 *   - `RECEIVED` que soma o saldo: `CASH`/`ELECTRONIC` com AS PARTES DITAS —
 *     split incluso (a especie soma as partes em dinheiro, o eletronico o
 *     resto) e o troco da nota dita, sem nota = sem troco;
 *   - `RECEIVED` abaixo do saldo: `UNKNOWN`/`UNDERPAID_DECLARED` (a conta
 *     cresceu depois da porta);
 *   - `RECEIVED` ou `PARTIAL` ACIMA do saldo: um pagamento online chegou no
 *     meio — `DOUBLE_PAID`, o saldo baixado com as partes da porta e o
 *     dinheiro que sobra na custodia (4.4, D3);
 *   - `PARTIAL` que agora cobre o saldo exato (o resto chegou online): a baixa
 *     com as partes ditas, como um `RECEIVED`;
 *   - `PARTIAL` abaixo do saldo: `UNKNOWN`/`UNDERPAID_DECLARED` — o
 *     recebimento parcial na conta ainda nao existe, e o operador decide;
 *   - `METHOD_UNKNOWN`: `UNKNOWN`/`NO_METHOD`, o caminho de sempre.
 *
 * (`NOT_RECEIVED` e decidido antes, em `planStop`, tambem sem conta.)
 */
function planFromDeclaration(
  base: Omit<StopPlan, 'kind' | 'remainingCents'>,
  stop: RunStopInput,
  declaration: RunStopDeclarationInput,
  remaining: number,
): StopPlan {
  const unknown = (unknownReason: StopUnknownReason): StopPlan => ({
    ...base,
    kind: 'UNKNOWN',
    remainingCents: remaining,
    unknownReason,
    declaredTenderedCents: declaration.cashTenderedCents,
  });
  if (declaration.outcome === 'METHOD_UNKNOWN') return unknown('NO_METHOD');
  if (
    declaration.outcome === 'PARTIAL' &&
    stop.paymentStatus === 'PARTIAL_AT_DOOR'
  ) {
    // A parte ja entrou no razao num recolhimento anterior: nada novo a
    // registrar, e a parada segue devendo o resto (4.5).
    return {
      ...base,
      kind: 'PARTIAL',
      remainingCents: remaining,
      declared: true,
      declaredTenderedCents: declaration.cashTenderedCents,
    };
  }
  if (
    (declaration.outcome !== 'RECEIVED' && declaration.outcome !== 'PARTIAL') ||
    declaration.parts.length === 0
  ) {
    return unknown('UNDERPAID_DECLARED');
  }
  const sum = declaration.parts.reduce((total, p) => total + p.amountCents, 0);
  const doorParts = unrecordedDoorParts(stop);
  if (sum > remaining && doorParts) {
    return doublePaid(base, stop, doorParts, remaining);
  }
  if (declaration.outcome === 'PARTIAL' && sum > 0 && sum < remaining) {
    /*
     * RECEBIDO EM PARTE (Entregas V3 4.5, PAY03). Ate o 4.4 isto era
     * `UNKNOWN`/`UNDERPAID_DECLARED` e so o operador podia dizer "nao recebido"
     * — o dinheiro que entrou ficava fora do razao. Agora as partes ditas
     * viram recebimento parcial da conta; o resto continua devendo, sem
     * desconto e sem receita inventada.
     */
    return {
      ...base,
      kind: 'PARTIAL',
      remainingCents: remaining,
      parts: plannedFromDoorParts(declaration.parts),
      declared: true,
      declaredTenderedCents: declaration.cashTenderedCents,
    };
  }
  if (sum !== remaining) return unknown('UNDERPAID_DECLARED');
  const parts: PlannedPart[] = declaration.parts.map((part) => {
    const tenderedCents =
      part.method === 'CASH'
        ? (part.tenderedCents ?? part.amountCents)
        : part.amountCents;
    return {
      method: part.method,
      amountCents: part.amountCents,
      tenderedCents,
      changeCents: tenderedCents - part.amountCents,
    };
  });
  return {
    ...base,
    kind: parts.every((part) => part.method === 'CASH') ? 'CASH' : 'ELECTRONIC',
    remainingCents: remaining,
    parts,
    declared: true,
    declaredTenderedCents: declaration.cashTenderedCents,
  };
}

/** As partes da porta como parcelas do razao: troco so da nota dita. */
function plannedFromDoorParts(
  parts: readonly DoorPaymentPart[],
): PlannedPart[] {
  return parts.map((part) => {
    const tenderedCents =
      part.method === 'CASH'
        ? (part.tenderedCents ?? part.amountCents)
        : part.amountCents;
    return {
      method: part.method,
      amountCents: part.amountCents,
      tenderedCents,
      changeCents: tenderedCents - part.amountCents,
    };
  });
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
    // v2 (Entregas V3 4.3): a declaracao da porta entra por id e revisao — a
    // correcao do motoboy muda o esperado, e a tela velha recebe o 409.
    v: COLLECT_SUMMARY_VERSION_V2,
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
        stop.declaration
          ? [stop.declaration.id, stop.declaration.revision]
          : null,
        // 4.5: a tentativa encerrada e as ocorrencias abertas mudam o que o
        // Recolher faz com a parada — a tela velha recebe o 409.
        stop.attemptEndedAt?.toISOString() ?? null,
        [...(stop.openIncidents ?? [])]
          .map((incident) => [incident.id, incident.status])
          .sort((a, b) => a[0].localeCompare(b[0])),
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
  const custody: DeliveryRunCollectBlock['custody'] = [];
  const partial: DeliveryRunCollectBlock['partial'] = [];
  const notReceivedLines: DeliveryRunCollectBlock['notReceived'] = [];
  const goodsToReturn: DeliveryRunCollectBlock['goodsToReturn'] = [];
  const incidentOpen: DeliveryRunCollectBlock['incidentOpen'] = [];
  let cashSalesCents = 0;
  let prepaidCents = 0;
  let alreadySettledCents = 0;
  let custodyCents = 0;

  for (const [index, item] of plan.entries()) {
    const stop = ordered[index];
    const goodsIncidents = item.pending ? openGoodsIncidentIds(stop) : [];
    if (goodsIncidents.length > 0) {
      blockers.push({
        code: 'INCIDENT_OPEN',
        deliveryId: stop.deliveryId,
        message:
          'Parada em rota com ocorrência aberta: se a mercadoria voltou, marque "Mercadoria voltou" nesta parada.',
      });
      // O dinheiro que ESTA parada soma no esperado logo abaixo: as partes em
      // dinheiro do plano dela e a custodia. E o que a volta da comida tira.
      incidentOpen.push({
        deliveryId: stop.deliveryId,
        incidentIds: goodsIncidents,
        cashCents:
          item.parts
            .filter((part) => part.method === 'CASH')
            .reduce((total, part) => total + part.amountCents, 0) +
          item.custodyCents,
      });
    } else if (item.pending) {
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
      case 'DOUBLE_PAID':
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
        if (item.kind === 'DOUBLE_PAID') {
          // A conta ja estava paga: o pre-pago e o de sempre. A custodia e o
          // dinheiro que sobrou, SEPARADO da venda.
          if (item.remainingCents === 0) {
            prepaidCents += stop.bill ? stop.bill.paidCents : stop.totalCents;
          }
          if (item.custodyCents > 0) {
            custodyCents += item.custodyCents;
            custody.push({
              deliveryId: stop.deliveryId,
              incidentId: null,
              amountCents: item.custodyCents,
            });
          }
        }
        break;
      case 'UNKNOWN':
        unknown.push({
          deliveryId: stop.deliveryId,
          remainingCents: item.remainingCents,
          reason: item.unknownReason,
          declaredTenderedCents: item.declaredTenderedCents,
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
                  : item.unknownReason === 'UNDERPAID_DECLARED'
                    ? stop.declaration
                      ? 'O motoboy declarou ter recebido menos que o saldo da conta: confira o que foi recebido nesta parada.'
                      : 'A nota declarada em dinheiro é menor que o saldo da conta: confira o que foi recebido nesta parada.'
                    : 'Forma de pagamento desconhecida: informe como o cliente pagou.',
        });
        break;
      case 'NOT_RECEIVED':
        // Nada entrou e nada e inventado: nao soma na especie, nao e
        // eletronico, nao e desconhecido — foi decidido. A corrida fica
        // pendente por esta parada (`STOP_NOT_RECEIVED`), no servico.
        notReceivedLines.push({
          deliveryId: stop.deliveryId,
          openCents: item.remainingCents,
          source:
            (options.resolutions ?? []).some(
              (entry) => entry.deliveryId === stop.deliveryId,
            ) || !stop.declaration
              ? 'OPERATOR'
              : 'DECLARATION',
          reasonCode: stop.declaration?.reasonCode ?? null,
        });
        break;
      case 'PARTIAL': {
        // O que entrou soma como sempre (especie e eletronico); o resto fica
        // devendo, nunca como desconto (4.5, PAY03).
        let receivedCents = 0;
        for (const part of item.parts) {
          receivedCents += part.amountCents;
          if (part.method === 'CASH') {
            cashSalesCents += part.amountCents;
          } else {
            electronic.push({
              deliveryId: stop.deliveryId,
              method: part.method,
              cents: part.amountCents,
              declared: true,
            });
          }
        }
        if (item.parts.length === 0) {
          receivedCents = stop.amountReceivedCents ?? 0;
        }
        partial.push({
          deliveryId: stop.deliveryId,
          receivedCents,
          openCents: Math.max(
            0,
            item.remainingCents - (item.parts.length > 0 ? receivedCents : 0),
          ),
        });
        break;
      }
      case 'GOODS_RETURN':
        goodsToReturn.push({ deliveryId: stop.deliveryId, incidentId: null });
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
        blocker.code === 'INCIDENT_OPEN' ||
        blocker.code === 'CODE_PENDING' ||
        blocker.code === 'ALREADY_COLLECTED',
    ),
    blockers,
    // A especie na mao do motoboy: a venda em dinheiro, o fundo que volta e a
    // custodia (Entregas V3 4.4) — tres numeros separados, nunca uma venda so.
    expectedCashCents:
      unknown.length > 0
        ? null
        : cashSalesCents + changeFundCents + custodyCents,
    cashSalesCents,
    changeFundCents,
    electronic,
    prepaidCents,
    alreadySettledCents,
    unknown,
    custodyCents,
    custody,
    partial,
    notReceived: notReceivedLines,
    goodsToReturn,
    incidentOpen,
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
  stops: readonly (Pick<RunStopInput, 'status'> & {
    attemptEndedAt?: Date | null;
  })[],
): DeliveryRunPhase {
  if (run.closedAt) return 'CLOSED';
  // A parada cuja tentativa a loja encerrou nao e mais "na rua" (4.5): a
  // comida esta voltando com o motoboy.
  if (
    stops.some(
      (stop) =>
        stop.status === 'DISPATCHED' && (stop.attemptEndedAt ?? null) === null,
    )
  ) {
    return 'ON_ROUTE';
  }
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
 * A PRESENCA QUE A CORRIDA TEM, com a regra de `readReturnState`: a da linha
 * da corrida quando ela existe; senao, o relato e a presenca so falam pela
 * corrida quando TODA parada entregue os tem (o mais recente vale). Uma regra
 * so para o DTO (`buildDeliveryRunDto`) e para o estado fisico
 * (`delivery-run-state.ts`): se as duas divergissem, o cartao diria "na loja"
 * e o despacho recusaria a mesma pessoa por "voltando".
 */
export function derivedRunPresence(
  head: Pick<RunHeadInput, 'returnedAt' | 'courierReportedReturnAt'>,
  stops: readonly {
    status: DeliveryStatus;
    returnedAt: Date | null;
    courierReportedReturnAt: Date | null;
  }[],
): { returnedAt: Date | null; courierReportedReturnAt: Date | null } {
  const delivered = stops.filter((stop) => stop.status === 'DELIVERED');
  const allDeliveredHave = (
    pick: (stop: (typeof delivered)[number]) => Date | null,
  ) =>
    delivered.length > 0 && delivered.every((stop) => pick(stop) !== null)
      ? latest(delivered.map(pick))
      : null;
  return {
    returnedAt: head.returnedAt ?? allDeliveredHave((stop) => stop.returnedAt),
    courierReportedReturnAt:
      head.courierReportedReturnAt ??
      allDeliveredHave((stop) => stop.courierReportedReturnAt),
  };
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
  const { collect } = buildCollectSummary(ordered, head);
  // Os carimbos que o DTO publica sao os MESMOS que decidem a fase: no grupo
  // legado a cabeca e sintetica (tudo nulo) e o relato/a presenca vem das
  // paradas — derivar a fase da cabeca crua devolvia RETURNING para uma corrida
  // cujo motoboy ja disse que voltou (assimetria apontada pelo benchmark,
  // 26/09/2026).
  const { courierReportedReturnAt, returnedAt } = derivedRunPresence(
    head,
    ordered,
  );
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
  // A DECLARACAO DA PORTA (Entregas V3 4.3): a revisao mais recente, por
  // relacao — nenhuma consulta por parada. Vale so a da tentativa atual.
  attemptNo: true,
  doorDeclarations: LATEST_DOOR_DECLARATION,
  // A TENTATIVA ENCERRADA e as ocorrencias ativas (Entregas V3 4.5): o que
  // faz a parada virar `GOODS_RETURN` ou `INCIDENT_OPEN`. Pela relacao
  // composta (mesmo tenant e filial), nenhuma consulta por parada.
  attemptEndedAt: true,
  incidents: {
    where: { status: { in: [...ACTIVE_INCIDENT_STATUSES] } },
    select: { id: true, kind: true, status: true, attemptNo: true },
    orderBy: { id: 'asc' },
  },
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
  // A ultima revisao do recibo (Entregas V3 6.1): o recolhimento acrescenta a
  // proxima com `receiptSeq + 1`, lido sob a mesma trava.
  receiptSeq: true,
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
  attemptNo?: number;
  doorDeclarations?: ReadonlyArray<{
    id: string;
    attemptNo: number;
    revision: number;
    outcome: string;
    reasonCode: string | null;
    parts: unknown;
    receivedCents: number;
    cashAmountCents: number;
    cashTenderedCents: number | null;
    changeCents: number;
  }>;
  deliveryCode?: string | null;
  deliveryCodeVerifiedAt?: Date | null;
  deliveryCodeWaivedAt?: Date | null;
  attemptEndedAt?: Date | null;
  incidents?: ReadonlyArray<{
    id: string;
    kind: string;
    status: string;
    attemptNo: number;
  }>;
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
    declaration: runStopDeclarationOf(row),
    attemptEndedAt: row.attemptEndedAt ?? null,
    // So as da TENTATIVA ATUAL: a ocorrencia de uma saida anterior e historia.
    openIncidents: (row.incidents ?? [])
      .filter((incident) => incident.attemptNo === (row.attemptNo ?? 0))
      .map(({ id, kind, status }) => ({ id, kind, status })),
    // O MESMO predicado de `settlePartnerPaidDelivery`: pedido do iFood, pago
    // no aplicativo, sem conta aqui. Com conta, quem prova e a conta.
    partnerPrepaid:
      bill === null &&
      isChannelOrderOrigin(row.order?.origin) &&
      row.order?.channelLink?.prepaid === true,
  };
}

/**
 * A declaracao da porta da TENTATIVA ATUAL, como o plano a le — ou nula (sem
 * declaracao, de outra tentativa, ou uma linha que esta casa nao escreveu: a
 * CHECK do banco garante as tres coisas que se conferem aqui).
 *
 * E o UNICO leitor da declaracao para o dinheiro da corrida: o plano do
 * Recolher e o recibo (inclusive a revisao do fechamento pelo caminho
 * unitario, `delivery-run-receipt-revisions.ts`) passam por aqui, com a
 * relacao `LATEST_DOOR_DECLARATION` no select.
 */
export function runStopDeclarationOf(
  row: Pick<RunStopRow, 'attemptNo' | 'doorDeclarations'>,
): RunStopDeclarationInput | null {
  const latest = declarationOfAttempt(row.doorDeclarations, row.attemptNo ?? 0);
  if (!latest || !isDoorPaymentOutcome(latest.outcome)) return null;
  const parts = readDoorPaymentParts(latest.parts);
  if (parts === null) return null;
  return {
    id: latest.id,
    revision: latest.revision,
    outcome: latest.outcome,
    reasonCode: isDoorPaymentReasonCode(latest.reasonCode)
      ? latest.reasonCode
      : null,
    parts,
    receivedCents: latest.receivedCents,
    cashAmountCents: latest.cashAmountCents,
    cashTenderedCents: latest.cashTenderedCents,
    changeCents: latest.changeCents,
  };
}
