import type { PaymentMethod } from '@prisma/client';
import { isValidCnpj, normalizeCnpj } from '../fiscal-profile-rules';

/** Fiscal detail from the scoped iFood order snapshot, never a ledger method. */
export type NfceIfoodPaymentEvidence = {
  type: 'ONLINE' | 'OFFLINE' | 'SUBSIDY';
  method:
    | 'CASH'
    | 'CREDIT'
    | 'DEBIT'
    | 'MEAL_VOUCHER'
    | 'FOOD_VOUCHER'
    | 'GIFT_CARD'
    | 'DIGITAL_WALLET'
    | 'PIX'
    | 'OTHER';
  brand: string | null;
  authorizationCode: string | null;
  acquirerDocument: string | null;
  walletName: string | null;
};

export class NfceIfoodPaymentError extends Error {
  constructor(readonly reason: 'UNSUPPORTED' | 'EVIDENCE_REQUIRED') {
    super(reason);
    this.name = 'NfceIfoodPaymentError';
  }
}

/** iFood payment facts have their own tPag, not CHANNEL_PREPAID's ledger label. */
export function ifoodPaymentGroup(
  evidence: NfceIfoodPaymentEvidence | null | undefined,
): {
  rule: Extract<PaymentRule, { kind: 'MONEY' }>;
  group: CardGroup | null;
  description?: string;
} {
  if (!evidence || !['ONLINE', 'OFFLINE', 'SUBSIDY'].includes(evidence.type))
    throw new NfceIfoodPaymentError('UNSUPPORTED');
  const plain = (tPag: string) => ({
    rule: { kind: 'MONEY', tPag, group: 'NONE', integration: null } as const,
    group: null,
  });
  if (evidence.type === 'SUBSIDY') {
    if (evidence.method !== 'OTHER')
      throw new NfceIfoodPaymentError('UNSUPPORTED');
    return { ...plain('99'), description: 'Subsidio iFood' };
  }
  const simple = new Map<string, string>([
    ['CASH', '01'],
    ['FOOD_VOUCHER', '10'],
    ['MEAL_VOUCHER', '11'],
    ['GIFT_CARD', '12'],
    ['DIGITAL_WALLET', '18'],
  ]);
  if (evidence.method === 'CASH' && evidence.type !== 'OFFLINE')
    throw new NfceIfoodPaymentError('UNSUPPORTED');
  const tPag = simple.get(evidence.method);
  if (tPag) return plain(tPag);
  if (!['CREDIT', 'DEBIT', 'PIX'].includes(evidence.method))
    throw new NfceIfoodPaymentError('UNSUPPORTED');
  const integrated = evidence.type === 'ONLINE';
  const document =
    typeof evidence.acquirerDocument === 'string'
      ? normalizeCnpj(evidence.acquirerDocument)
      : '';
  const cnpj = isValidCnpj(document) ? document : null;
  const code = authorization(evidence.authorizationCode);
  // ONLINE is not a POS payment: missing facts must not silently become type 2.
  if (integrated && (!cnpj || !code))
    throw new NfceIfoodPaymentError('EVIDENCE_REQUIRED');
  const brand =
    evidence.method === 'PIX' ? null : cardBrandCode(evidence.brand);
  return {
    rule: {
      kind: 'MONEY',
      tPag:
        evidence.method === 'CREDIT'
          ? '03'
          : evidence.method === 'DEBIT'
            ? '04'
            : '17',
      group: evidence.method === 'PIX' ? 'PIX_DYNAMIC' : 'CARD',
      integration: integrated ? 1 : 2,
    },
    group: {
      tipo_integracao: integrated ? '1' : '2',
      ...(cnpj ? { cnpj_credenciadora: cnpj } : {}),
      ...(code ? { numero_autorizacao: code } : {}),
      ...(brand ? { bandeira_operadora: brand } : {}),
    },
  };
}

/**
 * AS FORMAS DE PAGAMENTO DA NFC-e E O GRUPO DE CARTAO (nota fiscal, F3).
 *
 * Funcoes puras. O pagamento da conta vira `formas_pagamento` da Focus NFe:
 * `forma_pagamento` (tPag), `valor_pagamento` e, para cartao e Pix dinamico,
 * o grupo de cartao (`tipo_integracao`, `cnpj_credenciadora`,
 * `bandeira_operadora`, `numero_autorizacao`; nomes conferidos em
 * campos.focusnfe.com.br em 16/10/2026).
 *
 * Fatos (docs/design/nota-fiscal/fatos-externos.md, E4):
 *  - tPag 03, 04 e 17 exigem o grupo de cartao (NT 2023.004);
 *  - `tipo_integracao = 1` (pagamento integrado ao sistema) exige o CNPJ da
 *    credenciadora e o codigo de autorizacao; faltou, rejeicao 391;
 *  - `tipo_integracao = 2` (nao integrado, maquininha POS) deixa os dois
 *    opcionais;
 *  - no Pix dinamico, a autorizacao e o endToEndId.
 *
 * Por isso a regra da casa: quando o dado que o `1` exige NAO existe (Smart
 * sem autorizacao, Pix sem endToEndId, provedor sem CNPJ conhecido), o
 * pagamento sai como `2` e o montador registra o ajuste. A nota sai certa e o
 * caixa nao fica preso; a 391 nunca acontece por dado que faltou.
 */

/**
 * Os CNPJs das credenciadoras que o MaWall usa, A CONFERIR COM O CONTADOR
 * (T4). Mercado Pago Instituicao de Pagamento: 10.573.521/0001-91 (E4).
 * PagSeguro Internet Instituicao de Pagamento: 08.561.701/0001-01 (o cartao
 * online do trilho antigo).
 */
export const ACQUIRER_CNPJ: ReadonlyMap<string, string> = new Map([
  ['mercadopago', '10573521000191'],
  ['pagseguro', '08561701000101'],
  // A conta PagBank do restaurante (Connect) e a mesma instituicao.
  ['pagbank', '08561701000101'],
]);

/** "Mercado Pago", "MERCADOPAGO" e "mercado_pago" sao o mesmo provedor. */
export function acquirerCnpj(provider: string | null | undefined) {
  if (typeof provider !== 'string') return null;
  const key = provider.toLowerCase().replace(/[^a-z]/gu, '');
  return ACQUIRER_CNPJ.get(key) ?? null;
}

/**
 * A bandeira (tBand), tabela do leiaute (NT 2020.006, 01 a 27 e 99). A
 * entrada e o que o provedor devolve: no Mercado Pago o `payment_method_id`
 * (`visa`, `master`, `debvisa`, `debmaster`, `elo`...); no PagSeguro a marca
 * em maiusculas. `Map` e nao objeto: texto do provedor nunca acha prototipo.
 */
const BRAND_CODE: ReadonlyMap<string, string> = new Map([
  ['visa', '01'],
  ['debvisa', '01'],
  ['visaelectron', '01'],
  ['electron', '01'],
  ['master', '02'],
  ['mastercard', '02'],
  ['debmaster', '02'],
  ['maestro', '02'],
  ['amex', '03'],
  ['americanexpress', '03'],
  ['sorocred', '04'],
  ['diners', '05'],
  ['dinersclub', '05'],
  ['elo', '06'],
  ['debelo', '06'],
  ['hipercard', '07'],
  ['aura', '08'],
  ['cabal', '09'],
  ['debcabal', '09'],
  ['alelo', '10'],
  ['banescard', '11'],
  ['calcard', '12'],
  ['credz', '13'],
  ['discover', '14'],
  ['goodcard', '15'],
  ['greencard', '16'],
  ['hiper', '17'],
  ['jcb', '18'],
  ['mais', '19'],
  ['maxvan', '20'],
  ['policard', '21'],
  ['redecompras', '22'],
  ['sodexo', '23'],
  ['valecard', '24'],
  ['verocheque', '25'],
  ['vr', '26'],
  ['ticket', '27'],
]);

/** Bandeira conhecida -> codigo; desconhecida -> "99" (Outros); vazia -> null. */
export function cardBrandCode(brand: string | null | undefined) {
  if (typeof brand !== 'string') return null;
  const key = brand.toLowerCase().replace(/[^a-z]/gu, '');
  if (key.length === 0) return null;
  return BRAND_CODE.get(key) ?? '99';
}

/**
 * O que cada meio de pagamento da casa vira na nota. Um `Record` fechado: um
 * meio novo no enum nao compila ate alguem decidir o que ele e na nota.
 *  - `MONEY`: vira forma de pagamento com o tPag;
 *  - `DISCOUNT`: cortesia, que nao e pagamento, e desconto concedido;
 *  - `IGNORED`: o registro pendente, que nao e dinheiro (`bills.service`);
 *  - `OUT_OF_SCOPE`: o repasse contabil sem detalhamento fiscal. O iFood
 *    usa ifoodPaymentGroup com as evidencias do pedido original.
 */
export type PaymentRule =
  | {
      kind: 'MONEY';
      tPag: string;
      /** O grupo de cartao: nenhum, cartao ou Pix dinamico. */
      group: 'NONE' | 'CARD' | 'PIX_DYNAMIC';
      /** O `tipo_integracao` pretendido quando os dados existem. */
      integration: 1 | 2 | null;
    }
  | { kind: 'DISCOUNT' }
  | { kind: 'IGNORED' }
  | { kind: 'OUT_OF_SCOPE' };

export const PAYMENT_RULES: Readonly<Record<PaymentMethod, PaymentRule>> = {
  CASH: { kind: 'MONEY', tPag: '01', group: 'NONE', integration: null },
  // A maquininha que ninguem comanda (Point Mini vinculada ou de outra
  // adquirente): nao integrada.
  CREDIT_MACHINE: { kind: 'MONEY', tPag: '03', group: 'CARD', integration: 2 },
  DEBIT_MACHINE: { kind: 'MONEY', tPag: '04', group: 'CARD', integration: 2 },
  // Transferencia para a chave da casa: Pix ESTATICO (20), sem grupo.
  PIX_EXTERNAL: { kind: 'MONEY', tPag: '20', group: 'NONE', integration: null },
  // Vale-refeicao e 11 (migracao 20260818010000_vale_refeicao_no_link). O
  // montador antigo mandava 05, "credito loja": o defeito medido.
  VOUCHER: { kind: 'MONEY', tPag: '11', group: 'NONE', integration: null },
  COURTESY: { kind: 'DISCOUNT' },
  PENDING: { kind: 'IGNORED' },
  CHANNEL_PREPAID: { kind: 'OUT_OF_SCOPE' },
  // Pix do QR dinamico gerado pelo sistema: integrado, cAut = endToEndId.
  PIX_ONLINE: {
    kind: 'MONEY',
    tPag: '17',
    group: 'PIX_DYNAMIC',
    integration: 1,
  },
  // Cartao do link: comercio eletronico, integrado. Debito so quando a
  // evidencia disser `debit`.
  CARD_ONLINE: { kind: 'MONEY', tPag: '03', group: 'CARD', integration: 1 },
  // A Smart pela API de Orders: o sistema mandou o valor, integrado.
  CARD_TERMINAL_CREDIT: {
    kind: 'MONEY',
    tPag: '03',
    group: 'CARD',
    integration: 1,
  },
  CARD_TERMINAL_DEBIT: {
    kind: 'MONEY',
    tPag: '04',
    group: 'CARD',
    integration: 1,
  },
};

/**
 * A prova do cartao que o MaWall tem, de onde vier: o comprovante da Mini
 * (`CardMachineReceipt`), a cobranca da Smart (`PaymentCharge` pela API de
 * Orders) ou a cobranca do cartao online. Nunca numero de cartao.
 */
export type NfceCardEvidence = {
  /** `mercadopago`, `pagseguro`... decide o CNPJ da credenciadora. */
  provider: string | null;
  /** `payment_method_id` do Mercado Pago ou a marca do PagSeguro. */
  brand: string | null;
  /** `credit` | `debit` | `prepaid`, como o provedor diz; so o online usa. */
  cardType?: string | null;
  authorizationCode: string | null;
  /** NSU (`acquirer_reference`), usado quando nao ha autorizacao. */
  acquirerReference?: string | null;
};

export type NfcePixEvidence = {
  provider: string | null;
  /** E + 31 caracteres; hoje nenhum trilho guarda (decisao, F3). */
  endToEndId: string | null;
};

/** Por que o pagamento integrado saiu como nao integrado. */
export type CardIntegrationDowngrade =
  'MISSING_AUTHORIZATION' | 'UNKNOWN_ACQUIRER' | 'PIX_WITHOUT_END_TO_END';

export type CardGroup = {
  tipo_integracao: '1' | '2';
  cnpj_credenciadora?: string;
  bandeira_operadora?: string;
  numero_autorizacao?: string;
};

/** cAut: 1 a 128 caracteres visiveis (NT 2023.004 ampliou de 20 para 128). */
const AUTHORIZATION = /^[\x21-\x7E]{1,128}$/u;

/** endToEndId do Pix: "E", ISPB (8), data e hora (12) e 11 alfanumericos. */
const END_TO_END_ID = /^E[0-9]{8}[0-9]{12}[A-Za-z0-9]{11}$/u;

function authorization(value: string | null | undefined) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return AUTHORIZATION.test(trimmed) ? trimmed : null;
}

/** O tPag do cartao online: debito so com a evidencia dizendo debito. */
export function onlineCardTPag(evidence: NfceCardEvidence | null | undefined) {
  return evidence?.cardType?.trim().toLowerCase() === 'debit' ? '04' : '03';
}

/**
 * O grupo de cartao de UM pagamento. Devolve o grupo e, quando o integrado
 * virou nao integrado por falta de dado, o motivo.
 */
export function cardGroupFor(
  rule: Extract<PaymentRule, { kind: 'MONEY' }>,
  evidence: {
    card?: NfceCardEvidence | null;
    pix?: NfcePixEvidence | null;
  },
): { group: CardGroup | null; downgrade: CardIntegrationDowngrade | null } {
  if (rule.group === 'NONE') return { group: null, downgrade: null };

  if (rule.group === 'PIX_DYNAMIC') {
    const pix = evidence.pix ?? null;
    const endToEndId = pix?.endToEndId?.trim() ?? '';
    const cnpj = acquirerCnpj(pix?.provider);
    if (!END_TO_END_ID.test(endToEndId)) {
      return {
        group: { tipo_integracao: '2' },
        downgrade: 'PIX_WITHOUT_END_TO_END',
      };
    }
    if (!cnpj) {
      return { group: { tipo_integracao: '2' }, downgrade: 'UNKNOWN_ACQUIRER' };
    }
    return {
      group: {
        tipo_integracao: '1',
        cnpj_credenciadora: cnpj,
        numero_autorizacao: endToEndId,
      },
      downgrade: null,
    };
  }

  const card = evidence.card ?? null;
  const cnpj = acquirerCnpj(card?.provider);
  const brand = cardBrandCode(card?.brand);
  const code =
    authorization(card?.authorizationCode) ??
    authorization(card?.acquirerReference);
  const known = (group: CardGroup): CardGroup => ({
    ...group,
    ...(cnpj ? { cnpj_credenciadora: cnpj } : {}),
    ...(brand ? { bandeira_operadora: brand } : {}),
    ...(code ? { numero_autorizacao: code } : {}),
  });

  if (rule.integration === 1) {
    if (!cnpj) {
      return {
        group: known({ tipo_integracao: '2' }),
        downgrade: 'UNKNOWN_ACQUIRER',
      };
    }
    if (!code) {
      return {
        group: known({ tipo_integracao: '2' }),
        downgrade: 'MISSING_AUTHORIZATION',
      };
    }
    // Integrado: a bandeira desconhecida vai como 99 (Outros), nunca vazia.
    return {
      group: {
        tipo_integracao: '1',
        cnpj_credenciadora: cnpj,
        bandeira_operadora: brand ?? '99',
        numero_autorizacao: code,
      },
      downgrade: null,
    };
  }
  // Nao integrado: o que o comprovante trouxer vai junto; nada e exigido.
  return { group: known({ tipo_integracao: '2' }), downgrade: null };
}
