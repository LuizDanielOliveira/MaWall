import type {
  DeliveryStatus,
  OrderOrigin,
  PaymentChargeStatus,
  PaymentMethod,
  PublicOrderPaymentIntent,
} from '@prisma/client';
import {
  MAX_MONEY_INPUT_CENTS,
  MoneyInvariantError,
} from '@restaurant-os/money-core';
import {
  COURIER_DECLARED_PAYMENT_METHODS,
  needsCourierDeclaration,
  readCourierDeclaration,
  type CourierDeclaredPaymentMethod,
} from './courier-run';
import type {
  CourierStopPayment,
  CourierStopPaymentMethod,
} from './courier-stop-payment';
import { isChannelOrderOrigin } from '../orders/channel-origin';

/**
 * O PAGAMENTO NA PORTA — contrato PURO (Entregas V3, incremento 4, passo 4.0).
 *
 * Tres perguntas, tres funcoes, nenhuma consulta ao banco:
 *
 *   - `doorPaymentPolicy`: que formas ESTA porta aceita (PAY09);
 *   - `validateDoorPayment`: o que o motoboy declarou fecha com o que falta
 *     receber? (PAY01-PAY04, D11);
 *   - `doorPaymentView`: o que a tela deve dizer desta porta — cobrar, pago,
 *     cortesia, parceiro — a partir das linhas JA carregadas (PAY05).
 *
 * Nada aqui esta ligado a servico ou controller ainda: o passo 4.2 troca o
 * corpo de `stopPayment` por `doorPaymentView`, e o 4.3 passa a gravar a
 * declaracao validada aqui. Ate la este modulo so existe para ser provado.
 *
 * DINHEIRO SO EM CENTAVOS INTEIROS. Nenhuma conta usa ponto flutuante; valor
 * que nao e inteiro seguro e recusado (entrada do motoboy) ou lanca
 * `MoneyInvariantError` (numero que o proprio servidor calculou).
 *
 * RECUSA SEM PII. Os payloads de recusa carregam codigo, forma e centavos —
 * nunca nome, telefone, endereco ou texto livre. A mensagem e em pt-BR e diz
 * o que fazer, no estilo das outras recusas do portal.
 */

// ---------------------------------------------------------------------------
// Vocabulario
// ---------------------------------------------------------------------------

/**
 * O ESTADO DA PORTA, uma palavra por pergunta que a tela precisa responder.
 *
 * `DUE`: ha saldo e a forma e de porta. `ONLINE_PENDING`: o cliente escolheu
 * pagar online e o pagamento nao esta comprovado — nao e "pago" (PAY05) nem
 * "cobrar" por padrao (D4). `PAID`: comprovado (carimbo da baixa, conta sem
 * saldo, ou cobranca PAID/SETTLED quando nao ha conta). `COURTESY`: nada a
 * receber. `PARTNER`: quem responde pelo pagamento e o parceiro (iFood), e a
 * porta nao declara nada. `UNKNOWN`: a parada nao esta la.
 */
export const DOOR_PAYMENT_STATES = [
  'DUE',
  'ONLINE_PENDING',
  'PAID',
  'COURTESY',
  'PARTNER',
  'UNKNOWN',
] as const;
export type DoorPaymentState = (typeof DOOR_PAYMENT_STATES)[number];

/**
 * Os estados em que ha dinheiro para o motoboy receber. E neles que a base
 * (`paymentBasis`) e conferida mesmo sem declaracao (§1.4, passo 3).
 */
export const MONEY_BEARING_DOOR_STATES: readonly DoorPaymentState[] =
  Object.freeze(['DUE', 'ONLINE_PENDING'] as const);

/**
 * O QUE ACONTECEU NA PORTA. `RECEIVED`: recebeu tudo. `PARTIAL`: recebeu uma
 * parte. `NOT_RECEIVED`: entregou sem receber. `METHOD_UNKNOWN`: recebeu, mas
 * nao sabe dizer a forma — o operador resolve no recolhimento.
 */
export const DOOR_PAYMENT_OUTCOMES = [
  'RECEIVED',
  'PARTIAL',
  'NOT_RECEIVED',
  'METHOD_UNKNOWN',
] as const;
export type DoorPaymentOutcome = (typeof DOOR_PAYMENT_OUTCOMES)[number];

/**
 * POR QUE NAO RECEBEU (ou recebeu so uma parte). So vale com `NOT_RECEIVED`
 * ou `PARTIAL`, e e sempre opcional: e um chip, nao um formulario.
 * `CUSTOMER_CLAIMS_PAID_ONLINE` e o "Cliente diz que ja pagou" de D4.
 */
export const DOOR_PAYMENT_REASON_CODES = [
  'CUSTOMER_REFUSED',
  'CARD_DECLINED',
  'CUSTOMER_CLAIMS_PAID_ONLINE',
  'PAY_LATER',
  'NO_CHANGE',
  'OTHER',
] as const;
export type DoorPaymentReasonCode = (typeof DOOR_PAYMENT_REASON_CODES)[number];

/** Quem escreveu a declaracao. No incremento 4 so o motoboy escreve. */
export const DOOR_DECLARATION_SOURCES = ['COURIER', 'OPERATOR'] as const;
export type DoorDeclarationSource = (typeof DOOR_DECLARATION_SOURCES)[number];

/** Uma a quatro formas por porta (§1.3). */
export const DOOR_PAYMENT_MAX_PARTS = 4;

/**
 * D2 — O MOTOBOY PODE CORRIGIR A DECLARACAO, ate o recolhimento ou a baixa,
 * em no maximo tres revisoes auditadas (a original conta como a primeira). A
 * resolucao do operador no recolhimento continua vencendo.
 */
export const DOOR_DECLARATION_MAX_REVISIONS = 3;

/** Uma parte como ela chega do corpo — forma ainda nao conferida. */
export type DoorPaymentPartInput = {
  method: string;
  amountCents: number;
  tenderedCents?: number | null;
};

/** O `payment` do corpo v2 do "Concluir entrega" (§1.4), antes da conferencia. */
export type DoorPaymentInput = {
  outcome: string;
  parts?: readonly DoorPaymentPartInput[] | null;
  reasonCode?: string | null;
};

/**
 * Uma parte CONFERIDA. `tenderedCents` e a nota DITA pelo motoboy, crua: so
 * existe em dinheiro, e nulo quer dizer "nao disse nota" (recebeu contado).
 */
export type DoorPaymentPart = {
  method: CourierDeclaredPaymentMethod;
  amountCents: number;
  tenderedCents: number | null;
};

/**
 * A declaracao aceita, com os numeros que viram colunas de
 * `DeliveryDoorDeclaration` (§1.2). Invariantes provadas no spec:
 * `receivedCents = 0` sse `NOT_RECEIVED`; `receivedCents + openCents = due`
 * em `PARTIAL`; `changeCents = cashTenderedCents - cashAmountCents` quando ha
 * nota, zero sem ela.
 */
export type DoorPaymentAccepted = {
  outcome: DoorPaymentOutcome;
  reasonCode: DoorPaymentReasonCode | null;
  parts: DoorPaymentPart[];
  receivedCents: number;
  cashAmountCents: number;
  cashTenderedCents: number | null;
  changeCents: number;
  /** O que continua devendo depois desta porta: so `PARTIAL` e `NOT_RECEIVED`. */
  openCents: number;
};

/** A regra estrutural que uma declaracao `COURIER_PAYMENT_INVALID` quebrou. */
export type DoorPaymentInvalidRule =
  | 'OUTCOME'
  | 'REASON_CODE'
  | 'REASON_NOT_ALLOWED'
  | 'PARTS_NOT_ALLOWED'
  | 'PARTS_COUNT'
  | 'METHOD'
  | 'AMOUNT'
  | 'TENDERED_NOT_CASH'
  | 'TENDERED'
  | 'TENDERED_BELOW_AMOUNT'
  | 'CASH_PARTS';

/**
 * O que a porta levou em conta quando o motoboy olhou a tela (PAY06/PAY10).
 * O servidor recusa com 409 quando o que ele viu nao e mais verdade.
 */
export type DoorPaymentBasis = {
  dueCents: number | null;
  state: DoorPaymentState;
  declarationRevision: number | null;
};

/**
 * AS RECUSAS DESTE MODULO. `status` e o HTTP que o servico vai usar; o resto
 * e o corpo. Nenhum campo carrega dado pessoal.
 */
export type DoorPaymentRefusal =
  | {
      status: 400;
      code: 'COURIER_PAYMENT_PARTNER_AUTHORITY';
      message: string;
    }
  | {
      status: 400;
      code: 'COURIER_DECLARATION_NOT_ALLOWED';
      message: string;
    }
  | {
      status: 400;
      code: 'COURIER_PAYMENT_INVALID';
      rule: DoorPaymentInvalidRule;
      /** Indice (0..3) da parte recusada, ou nulo quando a regra e do todo. */
      partIndex: number | null;
      message: string;
    }
  | {
      status: 400;
      code: 'COURIER_PAYMENT_METHOD_NOT_ALLOWED';
      method: CourierDeclaredPaymentMethod;
      allowed: CourierDeclaredPaymentMethod[];
      message: string;
    }
  | {
      status: 400;
      code: 'COURIER_PAYMENT_SUM_MISMATCH';
      dueCents: number;
      sumCents: number;
      message: string;
    }
  | {
      status: 400;
      code: 'COURIER_PAYMENT_EXCEEDS_DUE';
      dueCents: number;
      sumCents: number;
      message: string;
    }
  | {
      status: 409;
      code: 'COURIER_PAYMENT_BASIS_CHANGED';
      current: DoorPaymentBasis;
      message: string;
    };

export type DoorPaymentRefusalCode = DoorPaymentRefusal['code'];

export type DoorPaymentValidation =
  | { ok: true; payment: DoorPaymentAccepted }
  | { ok: false; refusal: DoorPaymentRefusal };

export function isDoorPaymentOutcome(
  value: unknown,
): value is DoorPaymentOutcome {
  return (
    typeof value === 'string' &&
    (DOOR_PAYMENT_OUTCOMES as readonly string[]).includes(value)
  );
}

export function isDoorPaymentReasonCode(
  value: unknown,
): value is DoorPaymentReasonCode {
  return (
    typeof value === 'string' &&
    (DOOR_PAYMENT_REASON_CODES as readonly string[]).includes(value)
  );
}

export function isCourierDeclaredPaymentMethod(
  value: unknown,
): value is CourierDeclaredPaymentMethod {
  return (
    typeof value === 'string' &&
    (COURIER_DECLARED_PAYMENT_METHODS as readonly string[]).includes(value)
  );
}

// ---------------------------------------------------------------------------
// Politica de formas (PAY09)
// ---------------------------------------------------------------------------

/**
 * A origem do pedido, e `null` para a entrega avulsa criada pela loja sem
 * pedido — que e balcao/telefone para todos os efeitos (D1).
 */
export type DoorPaymentOrigin = OrderOrigin | null;

/**
 * As chaves da filial para o link publico — as MESMAS colunas que o checkout
 * repassa a `resolvePaymentIntent` (`public-order.service.ts`), com a MESMA
 * leitura do silencio de `payment-intent.ts`: dinheiro, cartao e Pix na
 * entrega ausentes valem LIGADO (formas que ja existiam); vale ausente vale
 * DESLIGADO (forma nova nasce desligada). O vale ainda depende da capability
 * global `PUBLIC_VOUCHER_ON_DELIVERY` — ver `DoorPaymentRelease`.
 */
export type DoorPaymentSettings = {
  publicOrderAcceptsCashOnDelivery?: boolean | null;
  publicOrderAcceptsCardOnDelivery?: boolean | null;
  publicOrderAcceptsPixOnDelivery?: boolean | null;
  publicOrderAcceptsVoucher?: boolean | null;
};

/**
 * O vinculo do parceiro. `hasLocalBill`: existe conta aqui para receber.
 * `prepaid`: o `ChannelOrderLink.prepaid` (nulo = o parceiro nao informou).
 */
export type DoorPaymentChannel = {
  hasLocalBill: boolean;
  prepaid: boolean | null;
};

/**
 * AS CAPABILITIES GLOBAIS QUE O CHECKOUT CONFERE junto das chaves da filial
 * (Entregas V3 4.2, alinhamento pedido na revisao do 4.0). O checkout aceita
 * vale so com `release.PUBLIC_VOUCHER_ON_DELIVERY && publicOrderAcceptsVoucher`
 * (`public-order.service.ts`); a porta do link publico espelha as DUAS chaves,
 * senao o motoboy declararia em vale uma forma que a vitrine nem ofereceu.
 * Ausente = desligada: e o `safeDefault` da capability.
 */
export type DoorPaymentRelease = {
  voucherOnDelivery: boolean;
};

export type DoorPaymentPolicy = {
  origin: DoorPaymentOrigin;
  /** As formas que a porta aceita, na ordem de `COURIER_DECLARED_PAYMENT_METHODS`. */
  allowedMethods: readonly CourierDeclaredPaymentMethod[];
  /** Nao nulo = nenhuma declaracao e aceita nesta porta, por este motivo. */
  refusal: 'COURIER_PAYMENT_PARTNER_AUTHORITY' | null;
  /** O parceiro diz que ja recebeu (`prepaid === true`): nada a cobrar na porta. */
  channelPrepaid: boolean;
};

/**
 * QUE FORMAS ESTA PORTA ACEITA (§1.3).
 *
 * | Origem | Formas |
 * |---|---|
 * | `PUBLIC_LINK` | as chaves da filial e a capability do vale, como no checkout |
 * | `INTERNAL` (e sem pedido) | as cinco formas de porta (D1) |
 * | `IFOOD` com conta local e nao pre-pago | as cinco formas de porta (D1) |
 * | `IFOOD` pre-pago, ou sem conta local | nenhuma: `COURIER_PAYMENT_PARTNER_AUTHORITY` |
 *
 * `PIX_ONLINE`, `CARD_ONLINE`, `COURTESY`, `PENDING`, `CHANNEL_PREPAID` e
 * `CARD_TERMINAL_*` nunca aparecem aqui: nao sao coisa que se recebe na porta
 * (o DTO os recusa antes, com 400 de validacao).
 */
export function doorPaymentPolicy(
  origin: DoorPaymentOrigin,
  settings: DoorPaymentSettings | null | undefined,
  channel: DoorPaymentChannel | null | undefined,
  release: DoorPaymentRelease | null = null,
): DoorPaymentPolicy {
  if (isChannelOrderOrigin(origin)) {
    const channelPrepaid = channel?.prepaid === true;
    const storeReceives = channel?.hasLocalBill === true && !channelPrepaid;
    return {
      origin,
      allowedMethods: storeReceives
        ? [...COURIER_DECLARED_PAYMENT_METHODS]
        : [],
      refusal: storeReceives ? null : 'COURIER_PAYMENT_PARTNER_AUTHORITY',
      channelPrepaid,
    };
  }
  if (origin === 'PUBLIC_LINK') {
    const accepts: Record<CourierDeclaredPaymentMethod, boolean> = {
      CASH: settings?.publicOrderAcceptsCashOnDelivery !== false,
      CREDIT_MACHINE: settings?.publicOrderAcceptsCardOnDelivery !== false,
      DEBIT_MACHINE: settings?.publicOrderAcceptsCardOnDelivery !== false,
      PIX_EXTERNAL: settings?.publicOrderAcceptsPixOnDelivery !== false,
      VOUCHER:
        release?.voucherOnDelivery === true &&
        settings?.publicOrderAcceptsVoucher === true,
    };
    return {
      origin,
      allowedMethods: COURIER_DECLARED_PAYMENT_METHODS.filter(
        (method) => accepts[method],
      ),
      refusal: null,
      channelPrepaid: false,
    };
  }
  return {
    origin,
    allowedMethods: [...COURIER_DECLARED_PAYMENT_METHODS],
    refusal: null,
    channelPrepaid: false,
  };
}

// ---------------------------------------------------------------------------
// Conferencia da declaracao
// ---------------------------------------------------------------------------

const PARTNER_AUTHORITY_MESSAGE =
  'O pagamento deste pedido é com o aplicativo parceiro; não há o que declarar na porta.';
const NOTHING_DUE_MESSAGE =
  'Esta entrega não tem pagamento na porta; não há forma a declarar.';

const INVALID_MESSAGES: Record<DoorPaymentInvalidRule, string> = {
  OUTCOME: 'Informe o que aconteceu com o pagamento nesta porta.',
  REASON_CODE: 'Motivo de pagamento inválido.',
  REASON_NOT_ALLOWED:
    'O motivo só se informa quando o pagamento não foi recebido ou foi recebido em parte.',
  PARTS_NOT_ALLOWED:
    'Sem pagamento recebido, não há forma nem valor a informar.',
  PARTS_COUNT: 'Informe de uma a quatro formas de pagamento.',
  METHOD: 'Forma de pagamento inválida para a porta.',
  AMOUNT: 'Valor de pagamento inválido.',
  TENDERED_NOT_CASH: 'A nota recebida só se declara em dinheiro.',
  TENDERED: 'Valor da nota inválido.',
  TENDERED_BELOW_AMOUNT:
    'A nota recebida não pode ser menor que o valor em dinheiro.',
  CASH_PARTS: 'Dinheiro entra uma vez só: some as notas numa parte.',
};

/** Uma mensagem por forma, no tom de `payment-intent.ts`: o que ESTA loja nao faz. */
const METHOD_NOT_ALLOWED_MESSAGES: Record<
  CourierDeclaredPaymentMethod,
  string
> = {
  CASH: 'Esta loja não recebe em dinheiro na entrega.',
  CREDIT_MACHINE: 'Esta loja não passa cartão na entrega.',
  DEBIT_MACHINE: 'Esta loja não passa cartão na entrega.',
  PIX_EXTERNAL: 'Esta loja não recebe Pix na entrega.',
  VOUCHER: 'Esta loja não recebe vale-refeição na entrega.',
};

const SUM_BELOW_DUE_MESSAGE =
  'A soma informada não fecha o valor a receber. Se o cliente pagou só uma parte, declare como parte recebida.';
const PARTIAL_COVERS_DUE_MESSAGE =
  'A soma informada já cobre o valor a receber: declare como recebido.';
const EXCEEDS_DUE_MESSAGE =
  'A soma informada passa do valor a receber. Dinheiro a mais é troco, e gorjeta não se registra aqui.';
const BASIS_CHANGED_MESSAGE =
  'O pagamento desta entrega mudou. Confira o valor antes de concluir.';

/** Centavos de ENTRADA: inteiro seguro de 1 ao teto de toda entrada da API. */
function isInputCents(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 1 &&
    value <= MAX_MONEY_INPUT_CENTS
  );
}

/**
 * O saldo vem do SERVIDOR (conta sob trava): nao inteiro ou negativo e defeito
 * nosso, nao do motoboy — lanca em vez de virar uma recusa que ele nao
 * consegue corrigir.
 */
function assertDueCents(dueCents: number | null): void {
  if (dueCents === null) return;
  if (!Number.isSafeInteger(dueCents) || dueCents < 0) {
    throw new MoneyInvariantError(
      'door payment due must be a non-negative safe integer (cents)',
    );
  }
}

function invalid(
  rule: DoorPaymentInvalidRule,
  partIndex: number | null = null,
): DoorPaymentValidation {
  return {
    ok: false,
    refusal: {
      status: 400,
      code: 'COURIER_PAYMENT_INVALID',
      rule,
      partIndex,
      message: INVALID_MESSAGES[rule],
    },
  };
}

/**
 * A DECLARACAO FECHA COM O QUE FALTA RECEBER? (§1.3)
 *
 * `dueCents` e o saldo CANONICO lido sob trava (`doorPaymentView(...).dueCents`
 * no 4.3). As regras, na ordem em que sao conferidas:
 *
 *   1. porta de parceiro (`policy.refusal`) nao aceita declaracao nenhuma;
 *   2. o resultado tem de ser um dos quatro;
 *   3. sem saldo (nulo ou zero) nao ha o que declarar;
 *   4. motivo so com `NOT_RECEIVED`/`PARTIAL`, e da lista;
 *   5. `NOT_RECEIVED` e `METHOD_UNKNOWN` nao levam partes —
 *      `METHOD_UNKNOWN` conta `receivedCents = due`;
 *   6. `RECEIVED`/`PARTIAL`: 1 a 4 partes, no maximo UMA em dinheiro; cada
 *      forma de porta e aceita pela politica; valor inteiro de 1 ao teto;
 *      nota so em dinheiro, inteira e nunca menor que o valor;
 *   7. soma acima do saldo e recusada (D11: sem gorjeta, sobra e troco);
 *      `RECEIVED` exige soma igual; `PARTIAL` exige 0 < soma < saldo.
 *
 * O troco sai da nota em dinheiro: `nota - valor`, zero sem nota.
 *
 * O caminho "Ja recebi do cliente" depois de a base mudar para pago (§1.7,
 * PAY06) passa por aqui com `dueCents` = o valor que o motoboy viu e
 * recebeu — quem decide esse numero e o servico do 4.4, nao esta funcao.
 */
export function validateDoorPayment(
  input: DoorPaymentInput,
  dueCents: number | null,
  policy: DoorPaymentPolicy,
): DoorPaymentValidation {
  assertDueCents(dueCents);
  if (policy.refusal === 'COURIER_PAYMENT_PARTNER_AUTHORITY') {
    return {
      ok: false,
      refusal: {
        status: 400,
        code: 'COURIER_PAYMENT_PARTNER_AUTHORITY',
        message: PARTNER_AUTHORITY_MESSAGE,
      },
    };
  }
  const outcome = input.outcome;
  if (!isDoorPaymentOutcome(outcome)) return invalid('OUTCOME');
  if (dueCents === null || dueCents === 0) {
    return {
      ok: false,
      refusal: {
        status: 400,
        code: 'COURIER_DECLARATION_NOT_ALLOWED',
        message: NOTHING_DUE_MESSAGE,
      },
    };
  }
  const reasonCode = input.reasonCode ?? null;
  if (reasonCode !== null) {
    if (!isDoorPaymentReasonCode(reasonCode)) return invalid('REASON_CODE');
    if (outcome !== 'NOT_RECEIVED' && outcome !== 'PARTIAL') {
      return invalid('REASON_NOT_ALLOWED');
    }
  }
  const rawParts = input.parts ?? [];

  if (outcome === 'NOT_RECEIVED' || outcome === 'METHOD_UNKNOWN') {
    if (rawParts.length > 0) return invalid('PARTS_NOT_ALLOWED');
    const received = outcome === 'METHOD_UNKNOWN' ? dueCents : 0;
    return {
      ok: true,
      payment: {
        outcome,
        reasonCode,
        parts: [],
        receivedCents: received,
        cashAmountCents: 0,
        cashTenderedCents: null,
        changeCents: 0,
        openCents: dueCents - received,
      },
    };
  }

  if (rawParts.length < 1 || rawParts.length > DOOR_PAYMENT_MAX_PARTS) {
    return invalid('PARTS_COUNT');
  }
  const parts: DoorPaymentPart[] = [];
  let cash: DoorPaymentPart | null = null;
  for (const [index, raw] of rawParts.entries()) {
    const method = raw.method;
    if (!isCourierDeclaredPaymentMethod(method)) {
      return invalid('METHOD', index);
    }
    if (!policy.allowedMethods.includes(method)) {
      return {
        ok: false,
        refusal: {
          status: 400,
          code: 'COURIER_PAYMENT_METHOD_NOT_ALLOWED',
          method,
          allowed: [...policy.allowedMethods],
          message: METHOD_NOT_ALLOWED_MESSAGES[method],
        },
      };
    }
    if (!isInputCents(raw.amountCents)) return invalid('AMOUNT', index);
    const tenderedCents = raw.tenderedCents ?? null;
    if (tenderedCents !== null) {
      if (method !== 'CASH') return invalid('TENDERED_NOT_CASH', index);
      if (!isInputCents(tenderedCents)) return invalid('TENDERED', index);
      if (tenderedCents < raw.amountCents) {
        return invalid('TENDERED_BELOW_AMOUNT', index);
      }
    }
    const part: DoorPaymentPart = {
      method,
      amountCents: raw.amountCents,
      tenderedCents,
    };
    if (method === 'CASH') {
      if (cash !== null) return invalid('CASH_PARTS', index);
      cash = part;
    }
    parts.push(part);
  }

  const sumCents = parts.reduce((sum, part) => sum + part.amountCents, 0);
  if (sumCents > dueCents) {
    return {
      ok: false,
      refusal: {
        status: 400,
        code: 'COURIER_PAYMENT_EXCEEDS_DUE',
        dueCents,
        sumCents,
        message: EXCEEDS_DUE_MESSAGE,
      },
    };
  }
  // Daqui para baixo a soma nao passa do saldo. `RECEIVED` curto e `PARTIAL`
  // que cobre tudo sao a mesma recusa: o resultado nao descreve a soma.
  const receivedShort = outcome === 'RECEIVED' && sumCents < dueCents;
  const partialCoversDue = outcome === 'PARTIAL' && sumCents === dueCents;
  if (receivedShort || partialCoversDue) {
    return {
      ok: false,
      refusal: {
        status: 400,
        code: 'COURIER_PAYMENT_SUM_MISMATCH',
        dueCents,
        sumCents,
        message:
          outcome === 'PARTIAL'
            ? PARTIAL_COVERS_DUE_MESSAGE
            : SUM_BELOW_DUE_MESSAGE,
      },
    };
  }
  const cashTenderedCents = cash?.tenderedCents ?? null;
  const cashAmountCents = cash?.amountCents ?? 0;
  return {
    ok: true,
    payment: {
      outcome,
      reasonCode,
      parts,
      receivedCents: sumCents,
      cashAmountCents,
      cashTenderedCents,
      changeCents:
        cashTenderedCents === null ? 0 : cashTenderedCents - cashAmountCents,
      openCents: dueCents - sumCents,
    },
  };
}

/**
 * A FORMA SOZINHA, como o corpo LEGADO do "Entreguei" a diz (26/09/2026): a
 * porta de parceiro e a politica da loja valem tambem para ela (PAY09, 4.3).
 * Sem isto o portal antigo contornaria, com `{ paymentMethod }`, a recusa que
 * o corpo v2 recebe. Nulo = a forma cabe nesta porta.
 */
export function doorMethodRefusal(
  method: CourierDeclaredPaymentMethod,
  policy: DoorPaymentPolicy,
): DoorPaymentRefusal | null {
  if (policy.refusal === 'COURIER_PAYMENT_PARTNER_AUTHORITY') {
    return {
      status: 400,
      code: 'COURIER_PAYMENT_PARTNER_AUTHORITY',
      message: PARTNER_AUTHORITY_MESSAGE,
    };
  }
  if (policy.allowedMethods.includes(method)) return null;
  return {
    status: 400,
    code: 'COURIER_PAYMENT_METHOD_NOT_ALLOWED',
    method,
    allowed: [...policy.allowedMethods],
    message: METHOD_NOT_ALLOWED_MESSAGES[method],
  };
}

/**
 * A BASE QUE O MOTOBOY VIU AINDA E A VERDADE? (§1.4, passo 3; correcao)
 *
 * Confere quando ha `payment` no corpo OU quando a porta tem dinheiro
 * (`MONEY_BEARING_DOOR_STATES`): um "Concluir" sem pagamento numa porta que
 * passou a pedir dinheiro tambem e recusado. Compara `dueCents` e `state`; a
 * revisao da declaracao so e comparada na CORRECAO (`requireRevision`), que e
 * um CAS contra a ultima revisao.
 *
 * Nulo = pode seguir. A recusa leva a base ATUAL (so centavos e estado).
 */
export function paymentBasisRefusal(
  sent: DoorPaymentBasis,
  current: DoorPaymentBasis,
  options: { paymentPresent: boolean; requireRevision?: boolean },
): DoorPaymentRefusal | null {
  const mustCheck =
    options.paymentPresent ||
    options.requireRevision === true ||
    MONEY_BEARING_DOOR_STATES.includes(current.state);
  if (!mustCheck) return null;
  const same =
    sent.dueCents === current.dueCents &&
    sent.state === current.state &&
    (options.requireRevision !== true ||
      sent.declarationRevision === current.declarationRevision);
  if (same) return null;
  return {
    status: 409,
    code: 'COURIER_PAYMENT_BASIS_CHANGED',
    current: {
      dueCents: current.dueCents,
      state: current.state,
      declarationRevision: current.declarationRevision,
    },
    message: BASIS_CHANGED_MESSAGE,
  };
}

/**
 * AS COLUNAS DE COMPATIBILIDADE (§1.2). A declaracao nova tambem preenche
 * `courierDeclaredPaymentMethod`/`courierDeclaredTenderedCents` quando e
 * `RECEIVED` de UMA parte na revisao 1 — para o recolhimento e a Central de
 * hoje continuarem lendo o que foi dito durante o rollout. Nulo = nao projeta.
 *
 * A nota projetada e a DITA ou, sem nota, o proprio valor: a declaracao nova
 * afirma troco zero quando nao ha nota, e deixar a coluna nula faria o
 * recolhimento de hoje cair na nota combinada do ticket e inventar um troco
 * que o motoboy nao deu.
 */
export function doorDeclarationCompatColumns(
  accepted: DoorPaymentAccepted,
  revision: number,
): {
  courierDeclaredPaymentMethod: CourierDeclaredPaymentMethod;
  courierDeclaredTenderedCents: number | null;
} | null {
  if (revision !== 1) return null;
  if (accepted.outcome !== 'RECEIVED' || accepted.parts.length !== 1) {
    return null;
  }
  const [part] = accepted.parts;
  return {
    courierDeclaredPaymentMethod: part.method,
    courierDeclaredTenderedCents:
      part.method === 'CASH' ? (part.tenderedCents ?? part.amountCents) : null,
  };
}

/**
 * As partes gravadas em `DeliveryDoorDeclaration.parts` (Json), lidas de
 * volta. Nulo = o Json nao e uma lista de partes validas — linha que ninguem
 * desta casa escreveu (a escrita passa por `validateDoorPayment`).
 */
export function readDoorPaymentParts(value: unknown): DoorPaymentPart[] | null {
  if (!Array.isArray(value)) return null;
  const parts: DoorPaymentPart[] = [];
  for (const entry of value as unknown[]) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      return null;
    }
    const record = entry as Record<string, unknown>;
    const method = record.method;
    const amountCents = record.amountCents;
    const tenderedCents = record.tenderedCents ?? null;
    if (!isCourierDeclaredPaymentMethod(method)) return null;
    if (!isInputCents(amountCents)) return null;
    if (tenderedCents !== null && !isInputCents(tenderedCents)) return null;
    parts.push({ method, amountCents, tenderedCents });
  }
  return parts;
}

/**
 * D2 — A DECLARACAO AINDA PODE SER CORRIGIDA PELO MOTOBOY? So com a parada
 * ENTREGUE, sem baixa (`settledAt`), com a corrida nao recolhida e abaixo do
 * teto de revisoes. Status ausente (chamador que nao o trouxe) = nao.
 */
export function declarationCorrectable(context: {
  stopStatus: DeliveryStatus | null | undefined;
  settledAt: Date | null | undefined;
  runCollectedAt: Date | null | undefined;
  latestRevision: number;
}): boolean {
  return (
    context.stopStatus === 'DELIVERED' &&
    (context.settledAt ?? null) === null &&
    (context.runCollectedAt ?? null) === null &&
    context.latestRevision < DOOR_DECLARATION_MAX_REVISIONS
  );
}

// ---------------------------------------------------------------------------
// A projecao da porta (PAY05)
// ---------------------------------------------------------------------------

/** A linha da entrega, como `stopPayment` a recebe, mais status e baixa. */
export type DoorPaymentRow = {
  totalCents: number;
  paymentStatus: string;
  paymentMethod: PaymentMethod | null;
  status?: DeliveryStatus;
  settledAt?: Date | null;
  courierDeclaredPaymentMethod?: PaymentMethod | null;
  courierDeclaredTenderedCents?: number | null;
  courierDeclaredAt?: Date | null;
};

export type DoorPaymentTicket = {
  paymentIntent: PublicOrderPaymentIntent | null;
  cashTenderedCents?: number | null;
};

export type DoorPaymentBill = { totalCents: number; paidCents: number };

/** Uma `PaymentCharge` do ticket (`publicOrderTicketId`): so o status importa. */
export type DoorPaymentCharge = { status: PaymentChargeStatus };

/** A ultima revisao de `DeliveryDoorDeclaration` da tentativa atual (4.1). */
export type DoorDeclarationRow = {
  id: string;
  revision: number;
  outcome: string;
  reasonCode: string | null;
  parts: unknown;
  receivedCents: number;
  changeCents: number;
  createdAt: Date;
};

/** O que o pagamento online provou: nada, algo em andamento, ou pago. */
export type DoorOnlineProof = 'NONE' | 'PENDING' | 'PAID';

export type DoorPaymentDeclarationView = {
  id: string;
  revision: number;
  outcome: DoorPaymentOutcome;
  reasonCode: DoorPaymentReasonCode | null;
  parts: DoorPaymentPart[];
  receivedCents: number;
  changeCents: number;
  at: string;
  correctable: boolean;
};

/**
 * A PORTA COMO O PORTAL E A CENTRAL A LEEM (§1.1). Os cinco campos de
 * `CourierStopPayment` continuam com o significado de hoje (o portal antigo
 * le so eles); os novos dizem o estado, a base e o que foi declarado.
 * Invariante: `totalCents === dueCents` e `expected === method`.
 */
export type DoorPaymentView = CourierStopPayment & {
  state: DoorPaymentState;
  dueCents: number | null;
  expected: CourierStopPaymentMethod;
  allowedMethods: CourierDeclaredPaymentMethod[];
  basis: DoorPaymentBasis;
  declaration: DoorPaymentDeclarationView | null;
  proven: { paidCents: number; online: DoorOnlineProof };
};

export type DoorPaymentViewInput = {
  row: DoorPaymentRow | undefined;
  ticket: DoorPaymentTicket | undefined;
  bill: DoorPaymentBill | undefined;
  /** As cobrancas do ticket, em lote no `readRun` (4.2). Ausente = nenhuma. */
  ticketCharges?: readonly DoorPaymentCharge[];
  declaration?: DoorDeclarationRow | null;
  policy: DoorPaymentPolicy;
  /** `DeliveryRun.collectedAt`, para dizer se a declaracao ainda se corrige. */
  runCollectedAt?: Date | null;
};

/** PAID/SETTLED prova; PENDING e DISPUTED estao em aberto; o resto e nada. */
export function onlineProofOf(
  charges: readonly DoorPaymentCharge[],
): DoorOnlineProof {
  if (charges.some((c) => c.status === 'PAID' || c.status === 'SETTLED')) {
    return 'PAID';
  }
  if (charges.some((c) => c.status === 'PENDING' || c.status === 'DISPUTED')) {
    return 'PENDING';
  }
  return 'NONE';
}

/**
 * D4 — nesta porta a tela NAO tem acao padrao: o motoboy escolhe entre uma
 * forma de porta e "Cliente diz que ja pagou". Cobrar nunca e o default.
 */
export function doorPaymentChoiceRequired(state: DoorPaymentState): boolean {
  return state === 'ONLINE_PENDING';
}

function isOnlineIntent(
  intent: PublicOrderPaymentIntent | null | undefined,
): boolean {
  return intent === 'PIX_ONLINE' || intent === 'CARD_ONLINE';
}

/**
 * A forma esperada na porta, na linguagem do portal: a intencao de porta do
 * ticket, senao a forma gravada na entrega. A MESMA tabela de `stopPayment`
 * (o spec compara as duas caso a caso).
 */
function expectedDoorMethod(
  row: DoorPaymentRow,
  ticket: DoorPaymentTicket | undefined,
): CourierStopPaymentMethod {
  const intent = ticket?.paymentIntent ?? null;
  if (
    intent === 'CASH_ON_DELIVERY' ||
    intent === 'CARD_ON_DELIVERY' ||
    intent === 'PIX_ON_DELIVERY' ||
    intent === 'VOUCHER_ON_DELIVERY'
  ) {
    return intent;
  }
  switch (row.paymentMethod) {
    case 'CASH':
      return 'CASH_ON_DELIVERY';
    case 'CREDIT_MACHINE':
    case 'DEBIT_MACHINE':
      return 'CARD_ON_DELIVERY';
    case 'PIX_EXTERNAL':
      return 'PIX_ON_DELIVERY';
    case 'VOUCHER':
      return 'VOUCHER_ON_DELIVERY';
    default:
      return 'UNKNOWN';
  }
}

function readDeclarationView(
  row: DoorDeclarationRow | null,
  context: {
    stopStatus: DeliveryStatus | undefined;
    settledAt: Date | null | undefined;
    runCollectedAt: Date | null | undefined;
  },
): DoorPaymentDeclarationView | null {
  if (row === null) return null;
  // A CHECK do banco garante os dois; uma linha fora deles nao foi escrita
  // por esta casa, e a resposta honesta e "nao ha declaracao legivel".
  if (!isDoorPaymentOutcome(row.outcome)) return null;
  const reasonCode = isDoorPaymentReasonCode(row.reasonCode)
    ? row.reasonCode
    : null;
  return {
    id: row.id,
    revision: row.revision,
    outcome: row.outcome,
    reasonCode,
    parts: readDoorPaymentParts(row.parts) ?? [],
    receivedCents: row.receivedCents,
    changeCents: row.changeCents,
    at: row.createdAt.toISOString(),
    correctable: declarationCorrectable({
      ...context,
      latestRevision: row.revision,
    }),
  };
}

/**
 * O QUE A TELA DIZ DESTA PORTA — e o conserto de PAY05.
 *
 * A ordem de quem prova:
 *
 *   1. sem linha → `UNKNOWN` (a parada sumiu entre duas consultas);
 *   2. `PAID` com prova: o carimbo da propria baixa (`paymentStatus`
 *      `PREPAID`), a conta sem saldo, ou — SEM conta — uma cobranca do ticket
 *      PAID/SETTLED. A intencao online SOZINHA nunca e prova: o cliente pode
 *      ter abandonado o pagamento;
 *   3. `COURTESY`: nada a receber;
 *   4. `PARTNER`: a politica diz que o parceiro responde pelo pagamento (nada
 *      se declara; pre-pago no parceiro = nada a cobrar);
 *   5. intencao online sem prova → `ONLINE_PENDING`, com o saldo da conta ou,
 *      sem conta, o total do pedido (D4: a tela exige escolha);
 *   6. o resto → `DUE`.
 *
 * `needsDeclaration` continua sendo o convite de `needsCourierDeclaration`,
 * mas so onde a declaracao seria ACEITA: porta com saldo, forma permitida
 * pela politica e nenhuma declaracao gravada.
 */
export function doorPaymentView(input: DoorPaymentViewInput): DoorPaymentView {
  const { row, ticket, bill, policy } = input;
  const proven = {
    paidCents: bill?.paidCents ?? 0,
    online: onlineProofOf(input.ticketCharges ?? []),
  };
  if (!row) {
    return {
      method: 'UNKNOWN',
      changeForCents: null,
      totalCents: null,
      declared: null,
      needsDeclaration: false,
      state: 'UNKNOWN',
      dueCents: null,
      expected: 'UNKNOWN',
      allowedMethods: [],
      basis: { dueCents: null, state: 'UNKNOWN', declarationRevision: null },
      declaration: null,
      proven,
    };
  }
  const declared = readCourierDeclaration(row);
  const declaration = readDeclarationView(input.declaration ?? null, {
    stopStatus: row.status,
    settledAt: row.settledAt,
    runCollectedAt: input.runCollectedAt,
  });
  const allowedMethods = [...policy.allowedMethods];
  const remaining = bill
    ? Math.max(0, bill.totalCents - bill.paidCents)
    : row.totalCents;
  const onlineIntent = isOnlineIntent(ticket?.paymentIntent);

  const build = (
    state: DoorPaymentState,
    method: CourierStopPaymentMethod,
    dueCents: number | null,
    changeForCents: number | null,
    needsDeclaration: boolean,
  ): DoorPaymentView => ({
    method,
    changeForCents,
    totalCents: dueCents,
    declared,
    needsDeclaration,
    state,
    dueCents,
    expected: method,
    allowedMethods,
    basis: {
      dueCents,
      state,
      declarationRevision: declaration?.revision ?? null,
    },
    declaration,
    proven,
  });

  const paid =
    row.paymentStatus === 'PREPAID' ||
    (bill !== undefined
      ? remaining === 0
      : onlineIntent && proven.online === 'PAID');
  if (paid) return build('PAID', 'PREPAID', null, null, false);
  if (row.paymentMethod === 'COURTESY') {
    return build('COURTESY', 'COURTESY', null, null, false);
  }

  const method = expectedDoorMethod(row, ticket);
  const changeForCents =
    method === 'CASH_ON_DELIVERY' ? (ticket?.cashTenderedCents ?? null) : null;

  if (policy.refusal === 'COURIER_PAYMENT_PARTNER_AUTHORITY') {
    return policy.channelPrepaid
      ? build('PARTNER', 'PREPAID', null, null, false)
      : build('PARTNER', method, remaining, changeForCents, false);
  }

  const needsDeclaration =
    declaration === null &&
    remaining > 0 &&
    allowedMethods.length > 0 &&
    needsCourierDeclaration(
      { method, changeForCents, totalCents: remaining },
      declared,
    );
  return build(
    onlineIntent ? 'ONLINE_PENDING' : 'DUE',
    method,
    remaining,
    changeForCents,
    needsDeclaration,
  );
}
