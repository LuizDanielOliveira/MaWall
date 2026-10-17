import type { OrderOrigin, PaymentMethod } from '@prisma/client';
import { isFocusRef } from '../documents/fiscal-document-keys';
import type { FiscalPresenceIndicator } from '../documents/fiscal-document.vocabulary';
import {
  effectiveFiscalCodes,
  missingFiscalFields,
  pickFiscalCodes,
  type FiscalCodeField,
  type FiscalCodes,
  type ProductFiscalCodes,
} from '../fiscal-codes';
import {
  isBrazilianState,
  isValidCnpj,
  normalizeCnpj,
  type FiscalProfileFields,
  type NonProductLineKey,
} from '../fiscal-profile-rules';
import {
  apportionCents,
  centsToDecimal,
  issuedAtForState,
  nfceText,
  quantityToDecimal,
  unitPriceToDecimal,
} from './nfce-format';
import {
  PAYMENT_RULES,
  cardGroupFor,
  onlineCardTPag,
  type CardGroup,
  type CardIntegrationDowngrade,
  type NfceCardEvidence,
  type NfcePixEvidence,
} from './nfce-payment-group';

/**
 * O MONTADOR DA NFC-e NO FORMATO DA FOCUS NFe (nota fiscal, passo F3).
 *
 * Reescreve o montador antigo (`integrations/fiscal/nfce-2026-payload.ts`,
 * formato da Nuvem Fiscal, que acabou em 31/07/2026; ninguem o importava e
 * ele foi apagado neste passo) e corrige os dois
 * defeitos medidos na decisao do dono:
 *  - TAXA DE SERVICO: a conta e subtotal + servico - desconto, e o antigo
 *    exigia pagamentos = itens - desconto; toda conta com servico reprovava.
 *    Aqui a taxa segue a regra do perfil fiscal (`serviceFeeMode`): item,
 *    outras despesas rateadas nos itens, ou fora da nota (e entao sai do
 *    pagamento, ver `trimOmitted`);
 *  - VALE-REFEICAO: saia 05 ("credito loja"); e 11.
 *
 * O MaWall NAO calcula imposto e a Focus tambem nao (D2, termos 10.1): o que
 * vai na nota sao os CODIGOS que o contador deu, herdados da categoria para o
 * produto campo a campo (D7, `effectiveFiscalCodes` do F1). Por isso o
 * montador so aceita a situacao tributaria que a nota leva SEM aliquota; a que
 * pede base e aliquota (CST 00, 10, 20...; CSOSN 101, 201...) e recusada com
 * codigo, porque o cadastro nao tem aliquota e inventar e pior que parar.
 *
 * PIS e COFINS ficam de fora: na NFC-e os grupos sao opcionais, e a pagina de
 * emissao da Focus nao os lista. IBS/CBS vai so no regime normal (CRT 3,
 * obrigatorio desde 03/08/2026), e so o CST que dispensa valores
 * (`CST_IBS_CBS_WITHOUT_VALUES`); no Simples e no MEI a tributacao comeca em
 * 2027 com nota tecnica propria (fatos externos E2 e E16).
 *
 * Funcao pura: sem banco, sem relogio (a hora vem de quem chama), sem rede.
 * O mesmo pedido com a mesma hora da sempre o mesmo corpo, byte a byte, com
 * as chaves na ordem do leiaute. A idempotencia do reenvio vem do `ref`, nao
 * dos bytes: a Focus aceita `data_emissao` so ate 5 min do agora (rejeicao
 * 704), entao o reenvio monta de novo com uma hora nova, e o corpo muda so
 * em `data_emissao`.
 *
 * Nomes de campo da Focus conferidos em doc.focusnfe.com.br e
 * campos.focusnfe.com.br em 16/10/2026. Ficam A CONFIRMAR na prova do fim
 * (T1-T4) os que a pagina da NFC-e nao lista e vem do leiaute geral:
 * `valor_troco` na raiz, `valor_outras_despesas`, `codigo_barras_*` e `cest`
 * no item, o endereco do destinatario e os dois campos de IBS/CBS. Tambem A
 * CONFIRMAR no T1: se a Focus deriva `codigo_municipio_destinatario` (cMun,
 * obrigatorio no endereco do destinatario) do nome do municipio; se nao
 * derivar, o disparo (FS-4b) busca o IBGE pelo CEP (`/fiscal/postal-codes`)
 * antes de montar.
 */

export type NfceChannel = 'DINE_IN' | 'COUNTER' | 'TAKEAWAY' | 'DELIVERY';

/**
 * De onde veio o pedido (`Order.origin`). Decide o intermediador: o salao e
 * o link proprio da loja vendem sem intermediador (indIntermed 0); o iFood e
 * intermediador (indIntermed 1, com CNPJ e cadastro dele), e a nota do pedido
 * do iFood esta fora deste plano (decisao do dono, secao 7): e recusada com
 * codigo proprio, qualquer que seja o pagamento.
 */
export type NfceOrigin = OrderOrigin;

/** O emitente, com as palavras do perfil fiscal da filial (F1). */
export type NfceEmitter = Pick<
  FiscalProfileFields,
  | 'cnpj'
  | 'taxRegime'
  | 'state'
  | 'sefazEnvironment'
  | 'serviceFeeMode'
  | 'deliveryFeeMode'
  | 'residualLineMode'
  | 'nonProductLineCodes'
>;

/** Linha da conta que e produto (`BillItem` com item de pedido). */
export type NfceProductLine = {
  kind: 'PRODUCT';
  productId: string;
  sku: string | null;
  description: string;
  quantity: number;
  /** O total que a conta cobrou; o unitario da nota sai dele. */
  totalCents: number;
  /** A excecao do produto (nulo herda tudo). */
  productCodes: Partial<ProductFiscalCodes> | null;
  categoryCodes: Partial<FiscalCodes> | null;
};

/**
 * Linha da conta que nao e produto: a taxa de entrega (`BillItem` sem item
 * de pedido) e a linha residual ("Outros valores do canal"). A taxa de
 * servico vem de `Bill.serviceFeeCents`, em `NfceSale.serviceFeeCents`.
 */
export type NfceFeeLine = {
  kind: 'DELIVERY_FEE' | 'RESIDUAL';
  description: string;
  totalCents: number;
};

export type NfceLine = NfceProductLine | NfceFeeLine;

export type NfceAddress = {
  street: string | null;
  number: string | null;
  complement?: string | null;
  district: string | null;
  cityName: string | null;
  cityIbgeCode?: string | null;
  state: string | null;
  postalCode: string | null;
};

export type NfceRecipient = {
  /** CPF (11 digitos) ou CNPJ (14, inclusive alfanumerico). */
  taxId: string;
  name?: string | null;
  address?: NfceAddress | null;
};

export type NfcePayment = {
  method: PaymentMethod;
  /**
   * O valor que entrou na conta, ja liquido de estorno. O pagamento estornado
   * por inteiro (zero, sem troco) sai da nota e fica no ajuste
   * `ZERO_PAYMENT_SKIPPED`; quem chama nao precisa filtrar.
   */
  amountCents: number;
  /** Troco, so no dinheiro: o cliente entregou `amount + change`. */
  changeCents?: number;
  card?: NfceCardEvidence | null;
  pix?: NfcePixEvidence | null;
};

export type NfceSale = {
  /** O `ref` da nota na Focus (`focusRefForDocument`). */
  ref: string;
  /** A hora da emissao; a Focus aceita ate 5 min do agora. */
  issuedAt: Date;
  channel: NfceChannel;
  origin: NfceOrigin;
  emitter: NfceEmitter;
  lines: NfceLine[];
  serviceFeeCents: number;
  discountCents: number;
  payments: NfcePayment[];
  recipient?: NfceRecipient | null;
};

/** O que o montador mudou do jeito que a conta estava, para o diario. */
export type NfceAdjustment =
  | { kind: 'LINE_OMITTED'; line: NonProductLineKey; cents: number }
  | { kind: 'ZERO_LINE_SKIPPED'; lineIndex: number }
  | { kind: 'COURTESY_AS_DISCOUNT'; cents: number }
  /**
   * O desconto passou dos itens: a sobra cobriu taxa (servico, entrega ou
   * outros valores). Sai das outras despesas e da taxa fora da nota.
   */
  | {
      kind: 'DISCOUNT_ON_FEES';
      otherExpensesCents: number;
      omittedCents: number;
    }
  /**
   * O CST do IBS/CBS pede o grupo de valores (base e aliquotas), que o MaWall
   * nao tem: o grupo inteiro do IBS/CBS sai do item (fatos externos E16).
   */
  | {
      kind: 'IBS_CBS_OMITTED';
      lineIndex?: number;
      line?: NonProductLineKey;
      cst: string;
    }
  /**
   * A taxa fora da nota saiu deste pagamento. `integrated`: o corte caiu num
   * pagamento integrado (`tipo_integracao` 1), cujo valor a adquirente tambem
   * informa a SEFAZ (Convenio ICMS 134/2016); o valor da nota fica abaixo do
   * autorizado e o cruzamento pode acusar a diferenca. O disparo (FS-4b) e o
   * contador (T4) decidem; para quem so recebe em cartao integrado, a taxa
   * como item ou outras despesas evita o corte.
   */
  | {
      kind: 'PAYMENT_TRIMMED';
      paymentIndex: number;
      cents: number;
      integrated: boolean;
    }
  /** Pagamento de valor zero (estornado por inteiro): fora da nota. */
  | { kind: 'ZERO_PAYMENT_SKIPPED'; paymentIndex: number }
  | {
      kind: 'CARD_NOT_INTEGRATED';
      paymentIndex: number;
      reason: CardIntegrationDowngrade;
    };

export type FocusNfceItem = Record<string, string>;

export type FocusNfcePayment = { forma_pagamento: string } & Record<
  string,
  string
>;

export type FocusNfceBody = Record<
  string,
  string | FocusNfceItem[] | FocusNfcePayment[]
>;

export type NfceBuildResult = {
  body: FocusNfceBody;
  /** vNF: o que a nota vale. */
  totalCents: number;
  presenceIndicator: FiscalPresenceIndicator;
  recipientTaxId: string | null;
  adjustments: NfceAdjustment[];
};

export const NFCE_BUILD_ERROR = {
  REF_INVALID: 'FISCAL_NFCE_REF_INVALID',
  ORIGIN_OUT_OF_SCOPE: 'FISCAL_NFCE_ORIGIN_OUT_OF_SCOPE',
  EMITTER_INVALID: 'FISCAL_NFCE_EMITTER_INVALID',
  AMOUNT_INVALID: 'FISCAL_NFCE_AMOUNT_INVALID',
  LINE_INVALID: 'FISCAL_NFCE_LINE_INVALID',
  EMPTY_SALE: 'FISCAL_NFCE_EMPTY_SALE',
  ITEM_CODES_MISSING: 'FISCAL_NFCE_ITEM_CODES_MISSING',
  ITEM_NEEDS_TAX_RATE: 'FISCAL_NFCE_ITEM_NEEDS_TAX_RATE',
  LINE_CODES_MISSING: 'FISCAL_NFCE_LINE_CODES_MISSING',
  DISCOUNT_EXCEEDS_ITEMS: 'FISCAL_NFCE_DISCOUNT_EXCEEDS_ITEMS',
  NON_POSITIVE_TOTAL: 'FISCAL_NFCE_NON_POSITIVE_TOTAL',
  NO_PAYMENT: 'FISCAL_NFCE_NO_PAYMENT',
  PAYMENT_OUT_OF_SCOPE: 'FISCAL_NFCE_PAYMENT_OUT_OF_SCOPE',
  CHANGE_NOT_CASH: 'FISCAL_NFCE_CHANGE_NOT_CASH',
  PAYMENT_MISMATCH: 'FISCAL_NFCE_PAYMENT_MISMATCH',
  RECIPIENT_INVALID: 'FISCAL_NFCE_RECIPIENT_INVALID',
  DELIVERY_RECIPIENT_REQUIRED: 'FISCAL_NFCE_DELIVERY_RECIPIENT_REQUIRED',
  DELIVERY_ADDRESS_REQUIRED: 'FISCAL_NFCE_DELIVERY_ADDRESS_REQUIRED',
} as const;

export type NfceBuildErrorCode =
  (typeof NFCE_BUILD_ERROR)[keyof typeof NFCE_BUILD_ERROR];

/**
 * A recusa do montador, com codigo e o LUGAR (linha, pagamento, campo). A
 * tela traduz pelo codigo; nada da conta (nome de cliente, CPF) vai na
 * mensagem.
 */
export class NfceBuildError extends Error {
  constructor(
    readonly code: NfceBuildErrorCode,
    readonly detail: {
      lineIndex?: number;
      paymentIndex?: number;
      line?: NonProductLineKey;
      fields?: string[];
      expectedCents?: number;
      paidCents?: number;
    } = {},
  ) {
    super(code);
    this.name = 'NfceBuildError';
  }
}

/** Natureza da operacao da NFC-e (padrao da referencia). */
const NATUREZA = 'VENDA AO CONSUMIDOR';

/**
 * Em homologacao a SEFAZ exige este texto na descricao do primeiro item
 * (rejeicao 373) e no nome do destinatario.
 */
export const HOMOLOGATION_ITEM_TEXT =
  'NOTA FISCAL EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL';
export const HOMOLOGATION_RECIPIENT_TEXT =
  'NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL';

/**
 * A situacao tributaria do ICMS que a nota leva SEM base nem aliquota. As
 * outras pedem valores que o MaWall nao tem (e nao calcula).
 *  - CST (regime normal e Simples com excesso): 40 isenta, 41 nao tributada,
 *    50 suspensao, 51 diferimento e 90 outras (grupos de valor opcionais no
 *    leiaute), 60 cobrado antes por substituicao tributaria;
 *  - CSOSN (Simples e MEI): 102, 103, 300, 400, 500 e 900.
 */
export const CST_ICMS_WITHOUT_RATE = ['40', '41', '50', '51', '60', '90'];
export const CSOSN_WITHOUT_RATE = ['102', '103', '300', '400', '500', '900'];

/**
 * O CST do IBS/CBS que vai na nota SEM o grupo de valores (gIBSCBS): 400
 * isencao e 410 imunidade e nao incidencia. Os outros (000 tributacao
 * integral, 200 aliquota reduzida, 510 diferimento...) pedem base e
 * aliquotas, que o MaWall nao tem (e nao calcula). Para eles o grupo do
 * IBS/CBS sai INTEIRO do item, porque o autorizador hoje nao rejeita a nota
 * sem o grupo (fatos externos E16) e um grupo pela metade pode cair no
 * schema. E a mesma regra do ICMS (nao inventar valor), sem parar a venda.
 * A CONFIRMAR com o contador no T4, e de novo quando a SEFAZ passar a exigir
 * o grupo.
 */
export const CST_IBS_CBS_WITHOUT_VALUES = ['400', '410'];

const LINE_PRODUCT_CODE: Record<NonProductLineKey, string> = {
  SERVICE_FEE: 'TAXA-SERVICO',
  DELIVERY_FEE: 'TAXA-ENTREGA',
  RESIDUAL: 'OUTROS-VALORES',
};

const LINE_DESCRIPTION: Record<NonProductLineKey, string> = {
  SERVICE_FEE: 'TAXA DE SERVICO',
  DELIVERY_FEE: 'TAXA DE ENTREGA',
  RESIDUAL: 'OUTROS VALORES',
};

const LINE_MODE_FIELD: Record<
  NonProductLineKey,
  'serviceFeeMode' | 'deliveryFeeMode' | 'residualLineMode'
> = {
  SERVICE_FEE: 'serviceFeeMode',
  DELIVERY_FEE: 'deliveryFeeMode',
  RESIDUAL: 'residualLineMode',
};

/** Um item que vai para a nota, antes do rateio. */
type DraftItem = {
  productCode: string;
  description: string;
  quantity: number;
  totalCents: number;
  codes: FiscalCodes;
  gtin: string | null;
  where: { lineIndex?: number; line?: NonProductLineKey };
};

function isCents(value: unknown, allowZero = true): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    (allowZero ? value >= 0 : value > 0)
  );
}

export function isValidCpf(cpf: string) {
  if (!/^[0-9]{11}$/u.test(cpf) || /^(.)\1{10}$/u.test(cpf)) return false;
  const digits = [...cpf].map(Number);
  const check = (length: number) => {
    let sum = 0;
    for (let index = 0; index < length; index += 1) {
      sum += digits[index] * (length + 1 - index);
    }
    const rest = (sum * 10) % 11;
    return rest === 10 ? 0 : rest;
  };
  return check(9) === digits[9] && check(10) === digits[10];
}

/** CPF ou CNPJ do destinatario, normalizado; `null` quando nao e nenhum. */
export function recipientTaxId(raw: string): {
  kind: 'CPF' | 'CNPJ';
  value: string;
} | null {
  const value = normalizeCnpj(raw);
  if (/^[0-9]{11}$/u.test(value)) {
    return isValidCpf(value) ? { kind: 'CPF', value } : null;
  }
  return isValidCnpj(value) ? { kind: 'CNPJ', value } : null;
}

/**
 * A situacao tributaria de UM item: confere o que falta pelo regime (a mesma
 * lista da prontidao, `missingFiscalFields`) e recusa a que pede aliquota.
 */
function checkItemCodes(
  codes: FiscalCodes,
  taxRegime: number,
  where: { lineIndex?: number; line?: NonProductLineKey },
) {
  const missing = missingFiscalFields(codes, taxRegime);
  if (missing.length > 0) {
    throw new NfceBuildError(
      where.line
        ? NFCE_BUILD_ERROR.LINE_CODES_MISSING
        : NFCE_BUILD_ERROR.ITEM_CODES_MISSING,
      { ...where, fields: missing },
    );
  }
  const simples = taxRegime === 1 || taxRegime === 4;
  const field: FiscalCodeField = simples ? 'csosn' : 'cstIcms';
  const allowed = simples ? CSOSN_WITHOUT_RATE : CST_ICMS_WITHOUT_RATE;
  if (!allowed.includes(String(codes[field]))) {
    throw new NfceBuildError(NFCE_BUILD_ERROR.ITEM_NEEDS_TAX_RATE, {
      ...where,
      fields: [field],
    });
  }
}

function checkEmitter(emitter: NfceEmitter) {
  const cnpj = emitter.cnpj ? normalizeCnpj(emitter.cnpj) : '';
  const invalid: string[] = [];
  if (!isValidCnpj(cnpj)) invalid.push('cnpj');
  if (
    !Number.isInteger(emitter.taxRegime) ||
    Number(emitter.taxRegime) < 1 ||
    Number(emitter.taxRegime) > 4
  ) {
    invalid.push('taxRegime');
  }
  if (!isBrazilianState(emitter.state)) invalid.push('state');
  if (
    emitter.sefazEnvironment !== 'HOMOLOGACAO' &&
    emitter.sefazEnvironment !== 'PRODUCAO'
  ) {
    invalid.push('sefazEnvironment');
  }
  if (invalid.length > 0) {
    throw new NfceBuildError(NFCE_BUILD_ERROR.EMITTER_INVALID, {
      fields: invalid,
    });
  }
  return {
    cnpj,
    taxRegime: Number(emitter.taxRegime),
    state: emitter.state as Parameters<typeof issuedAtForState>[1],
  };
}

function lineMode(emitter: NfceEmitter, line: NonProductLineKey) {
  return emitter[LINE_MODE_FIELD[line]];
}

/** O endereco completo da entrega, ou a lista do que falta. */
function deliveryAddress(address: NfceAddress | null | undefined) {
  const street = nfceText(address?.street, 60);
  const number = nfceText(address?.number, 60);
  const complement = nfceText(address?.complement, 60);
  const district = nfceText(address?.district, 60);
  const cityName = nfceText(address?.cityName, 60);
  const cityIbgeCode = /^[0-9]{7}$/u.test(address?.cityIbgeCode ?? '')
    ? (address?.cityIbgeCode ?? null)
    : null;
  const state = address?.state?.trim().toUpperCase() ?? '';
  const postalCode = (address?.postalCode ?? '').replace(/\D/gu, '');
  const missing: string[] = [];
  if (!street) missing.push('street');
  if (!number) missing.push('number');
  if (!district) missing.push('district');
  if (!cityName) missing.push('cityName');
  if (!isBrazilianState(state)) missing.push('state');
  if (postalCode.length !== 8) missing.push('postalCode');
  if (missing.length > 0) return { missing };
  return {
    address: {
      logradouro_destinatario: street as string,
      numero_destinatario: number as string,
      ...(complement ? { complemento_destinatario: complement } : {}),
      bairro_destinatario: district as string,
      municipio_destinatario: cityName as string,
      ...(cityIbgeCode ? { codigo_municipio_destinatario: cityIbgeCode } : {}),
      uf_destinatario: state,
      cep_destinatario: postalCode,
    },
  };
}

/**
 * A TAXA FORA DA NOTA sai do pagamento: o cliente pagou o servico, mas a
 * nota nao o leva (`OMIT`), e a SEFAZ confere pagamentos contra o total da
 * nota. Sai primeiro dos pagamentos SEM grupo de cartao (dinheiro, Pix na
 * chave, vale), depois dos cartoes nao integrados (`tipo_integracao` 2) e
 * por ultimo dos integrados (1), cada grupo do ultimo para o primeiro; o
 * pagamento que zera sai da nota. Quem chama ja conferiu que os pagamentos
 * cobrem a nota mais a taxa, entao a taxa sempre sai inteira.
 *
 * O corte num integrado e o ultimo recurso e fica marcado no ajuste
 * (`integrated`): a adquirente informa a SEFAZ o valor que autorizou
 * (Convenio ICMS 134/2016), e a nota passa a dizer menos que isso.
 */
function trimOmitted(
  payments: Array<{ index: number; cents: number; group: CardGroup | null }>,
  omittedCents: number,
  adjustments: NfceAdjustment[],
) {
  let left = omittedCents;
  const rank = (payment: { group: CardGroup | null }) =>
    payment.group === null ? 0 : payment.group.tipo_integracao === '1' ? 2 : 1;
  const order = [0, 1, 2].flatMap((tier) =>
    payments.filter((payment) => rank(payment) === tier).reverse(),
  );
  for (const payment of order) {
    if (left === 0) break;
    const cut = Math.min(left, payment.cents);
    if (cut === 0) continue;
    payment.cents -= cut;
    left -= cut;
    adjustments.push({
      kind: 'PAYMENT_TRIMMED',
      paymentIndex: payment.index,
      cents: cut,
      integrated: rank(payment) === 2,
    });
  }
}

export function buildNfceBody(sale: NfceSale): NfceBuildResult {
  if (typeof sale.ref !== 'string' || !isFocusRef(sale.ref)) {
    throw new NfceBuildError(NFCE_BUILD_ERROR.REF_INVALID);
  }
  if (sale.origin !== 'INTERNAL' && sale.origin !== 'PUBLIC_LINK') {
    throw new NfceBuildError(NFCE_BUILD_ERROR.ORIGIN_OUT_OF_SCOPE);
  }
  const emitter = checkEmitter(sale.emitter);
  const homologation = sale.emitter.sefazEnvironment === 'HOMOLOGACAO';
  if (!isCents(sale.serviceFeeCents) || !isCents(sale.discountCents)) {
    throw new NfceBuildError(NFCE_BUILD_ERROR.AMOUNT_INVALID);
  }
  const adjustments: NfceAdjustment[] = [];

  // 1. Os itens da nota, e as linhas sem produto pela regra do perfil.
  const items: DraftItem[] = [];
  let otherExpensesCents = 0;
  let omittedCents = 0;
  const nonProductLine = (
    line: NonProductLineKey,
    cents: number,
    description: string | null,
  ) => {
    const mode = lineMode(sale.emitter, line);
    if (mode === 'OTHER_EXPENSES') {
      otherExpensesCents += cents;
    } else if (mode === 'ITEM') {
      const codes = pickFiscalCodes(sale.emitter.nonProductLineCodes?.[line]);
      checkItemCodes(codes, emitter.taxRegime, { line });
      items.push({
        productCode: LINE_PRODUCT_CODE[line],
        description: description ?? LINE_DESCRIPTION[line],
        quantity: 1,
        totalCents: cents,
        codes,
        gtin: null,
        where: { line },
      });
    } else {
      omittedCents += cents;
      adjustments.push({ kind: 'LINE_OMITTED', line, cents });
    }
  };

  sale.lines.forEach((line, lineIndex) => {
    if (!isCents(line.totalCents)) {
      throw new NfceBuildError(NFCE_BUILD_ERROR.LINE_INVALID, { lineIndex });
    }
    if (line.totalCents === 0) {
      adjustments.push({ kind: 'ZERO_LINE_SKIPPED', lineIndex });
      return;
    }
    if (line.kind !== 'PRODUCT') {
      nonProductLine(
        line.kind,
        line.totalCents,
        line.kind === 'RESIDUAL' ? nfceText(line.description, 120) : null,
      );
      return;
    }
    const description = nfceText(line.description, 120);
    if (!description || !isCents(line.quantity, false)) {
      throw new NfceBuildError(NFCE_BUILD_ERROR.LINE_INVALID, { lineIndex });
    }
    const { codes } = effectiveFiscalCodes(
      line.productCodes,
      line.categoryCodes,
    );
    checkItemCodes(codes, emitter.taxRegime, { lineIndex });
    const sku = nfceText(line.sku, 60);
    const gtin = line.productCodes?.gtin?.trim() || null;
    items.push({
      productCode: sku ?? line.productId,
      description,
      quantity: line.quantity,
      totalCents: line.totalCents,
      codes,
      gtin,
      where: { lineIndex },
    });
  });
  if (sale.serviceFeeCents > 0) {
    nonProductLine('SERVICE_FEE', sale.serviceFeeCents, null);
  }
  if (items.length === 0) {
    throw new NfceBuildError(NFCE_BUILD_ERROR.EMPTY_SALE);
  }

  // 2. Os pagamentos: cortesia vira desconto; pendente nao e dinheiro.
  let courtesyCents = 0;
  const money: Array<{
    index: number;
    cents: number;
    changeCents: number;
    tPag: string;
    group: CardGroup | null;
  }> = [];
  sale.payments.forEach((payment, paymentIndex) => {
    const rule = PAYMENT_RULES[payment.method];
    if (!rule) {
      throw new NfceBuildError(NFCE_BUILD_ERROR.PAYMENT_OUT_OF_SCOPE, {
        paymentIndex,
      });
    }
    if (rule.kind === 'IGNORED') return;
    if (!isCents(payment.amountCents)) {
      throw new NfceBuildError(NFCE_BUILD_ERROR.AMOUNT_INVALID, {
        paymentIndex,
      });
    }
    const changeCents = payment.changeCents ?? 0;
    if (!isCents(changeCents)) {
      throw new NfceBuildError(NFCE_BUILD_ERROR.AMOUNT_INVALID, {
        paymentIndex,
      });
    }
    if (changeCents > 0 && payment.method !== 'CASH') {
      throw new NfceBuildError(NFCE_BUILD_ERROR.CHANGE_NOT_CASH, {
        paymentIndex,
      });
    }
    if (rule.kind === 'OUT_OF_SCOPE') {
      throw new NfceBuildError(NFCE_BUILD_ERROR.PAYMENT_OUT_OF_SCOPE, {
        paymentIndex,
      });
    }
    // Estornado por inteiro: nao entrou dinheiro, nao vai na nota. Troco sem
    // valor pago e conta torta, e e recusado.
    if (payment.amountCents === 0) {
      if (changeCents > 0) {
        throw new NfceBuildError(NFCE_BUILD_ERROR.AMOUNT_INVALID, {
          paymentIndex,
        });
      }
      adjustments.push({ kind: 'ZERO_PAYMENT_SKIPPED', paymentIndex });
      return;
    }
    if (rule.kind === 'DISCOUNT') {
      courtesyCents += payment.amountCents;
      return;
    }
    const tPag =
      payment.method === 'CARD_ONLINE'
        ? onlineCardTPag(payment.card)
        : rule.tPag;
    const { group, downgrade } = cardGroupFor(rule, {
      card: payment.card,
      pix: payment.pix,
    });
    if (downgrade) {
      adjustments.push({
        kind: 'CARD_NOT_INTEGRATED',
        paymentIndex,
        reason: downgrade,
      });
    }
    money.push({
      index: paymentIndex,
      cents: payment.amountCents,
      changeCents,
      tPag,
      group,
    });
  });
  if (courtesyCents > 0) {
    adjustments.push({ kind: 'COURTESY_AS_DISCOUNT', cents: courtesyCents });
  }
  if (money.length === 0) {
    throw new NfceBuildError(NFCE_BUILD_ERROR.NO_PAYMENT);
  }

  // 3. Rateio do desconto (com a cortesia) e das outras despesas por item.
  // Na nota o desconto e do item e nao passa dele. O que sobra dos itens
  // cobriu taxa (a cortesia de uma conta inteira, com o servico): sai das
  // outras despesas e, depois, da taxa fora da nota. Sobra alem disso e
  // desconto maior que a conta, e e recusado.
  const weights = items.map((item) => item.totalCents);
  const productsCents = weights.reduce((acc, cents) => acc + cents, 0);
  const discountCents = sale.discountCents + courtesyCents;
  const itemsDiscountCents = Math.min(discountCents, productsCents);
  const excessCents = discountCents - itemsDiscountCents;
  const fromOtherCents = Math.min(excessCents, otherExpensesCents);
  const fromOmittedCents = Math.min(excessCents - fromOtherCents, omittedCents);
  if (fromOtherCents + fromOmittedCents < excessCents) {
    throw new NfceBuildError(NFCE_BUILD_ERROR.DISCOUNT_EXCEEDS_ITEMS);
  }
  if (excessCents > 0) {
    adjustments.push({
      kind: 'DISCOUNT_ON_FEES',
      otherExpensesCents: fromOtherCents,
      omittedCents: fromOmittedCents,
    });
  }
  otherExpensesCents -= fromOtherCents;
  omittedCents -= fromOmittedCents;
  const discounts = apportionCents(itemsDiscountCents, weights);
  const others = apportionCents(otherExpensesCents, weights);
  const totalCents = productsCents - itemsDiscountCents + otherExpensesCents;
  if (totalCents <= 0) {
    throw new NfceBuildError(NFCE_BUILD_ERROR.NON_POSITIVE_TOTAL);
  }

  // 4. Pagamentos contra a conta: a nota mais a taxa fora dela. O detalhe da
  // recusa traz os dois valores como entraram, antes de a taxa sair.
  const paidCents = money.reduce((acc, payment) => acc + payment.cents, 0);
  if (paidCents !== totalCents + omittedCents) {
    throw new NfceBuildError(NFCE_BUILD_ERROR.PAYMENT_MISMATCH, {
      expectedCents: totalCents + omittedCents,
      paidCents,
    });
  }
  trimOmitted(money, omittedCents, adjustments);

  // 5. O destinatario: opcional na mesa e no balcao, obrigatorio na entrega.
  // A retirada pedida pelo link proprio sai presencial (1): o cliente busca
  // no balcao, e o vocabulario do documento fiscal so tem 1, 4 e 5. Se o
  // contador pedir 2 (internet, com endereco, fatos externos E15), muda aqui
  // e no vocabulario: A CONFIRMAR no T4.
  const delivery = sale.channel === 'DELIVERY';
  const presenceIndicator: FiscalPresenceIndicator = delivery ? 4 : 1;
  let recipient: Record<string, string> = {};
  let taxId: string | null = null;
  if (sale.recipient) {
    const parsed = recipientTaxId(sale.recipient.taxId ?? '');
    if (!parsed) throw new NfceBuildError(NFCE_BUILD_ERROR.RECIPIENT_INVALID);
    taxId = parsed.value;
    const name = homologation
      ? HOMOLOGATION_RECIPIENT_TEXT
      : nfceText(sale.recipient.name, 60);
    recipient = {
      ...(name ? { nome_destinatario: name } : {}),
      ...(parsed.kind === 'CPF'
        ? { cpf_destinatario: parsed.value }
        : { cnpj_destinatario: parsed.value }),
      // Consumidor final, nao contribuinte do ICMS.
      indicador_inscricao_estadual_destinatario: '9',
    };
  }
  if (delivery) {
    // Ajuste SINIEF 9/2026: entrega leva destinatario e endereco (787, 788).
    if (!sale.recipient) {
      throw new NfceBuildError(NFCE_BUILD_ERROR.DELIVERY_RECIPIENT_REQUIRED);
    }
    const address = deliveryAddress(sale.recipient.address);
    if ('missing' in address) {
      throw new NfceBuildError(NFCE_BUILD_ERROR.DELIVERY_ADDRESS_REQUIRED, {
        fields: address.missing,
      });
    }
    recipient = { ...recipient, ...address.address };
  }

  // 6. O corpo, na ordem do leiaute.
  const crt3 = emitter.taxRegime === 3;
  const simples = emitter.taxRegime === 1 || emitter.taxRegime === 4;
  const bodyItems: FocusNfceItem[] = items.map((item, index) => {
    const cstIbsCbs = String(item.codes.cstIbsCbs);
    const ibsCbs = crt3 && CST_IBS_CBS_WITHOUT_VALUES.includes(cstIbsCbs);
    if (crt3 && !ibsCbs) {
      adjustments.push({
        kind: 'IBS_CBS_OMITTED',
        ...item.where,
        cst: cstIbsCbs,
      });
    }
    const quantity = quantityToDecimal(item.quantity);
    const unit = unitPriceToDecimal(item.totalCents, item.quantity);
    const gtin = item.gtin ?? 'SEM GTIN';
    const description =
      homologation && index === 0 ? HOMOLOGATION_ITEM_TEXT : item.description;
    return {
      numero_item: String(index + 1),
      codigo_produto: item.productCode,
      descricao: description,
      codigo_ncm: String(item.codes.ncm),
      cfop: String(item.codes.cfop),
      ...(item.codes.cest ? { cest: item.codes.cest } : {}),
      unidade_comercial: String(item.codes.unit),
      quantidade_comercial: quantity,
      valor_unitario_comercial: unit,
      valor_bruto: centsToDecimal(item.totalCents),
      unidade_tributavel: String(item.codes.unit),
      quantidade_tributavel: quantity,
      valor_unitario_tributavel: unit,
      codigo_barras_comercial: gtin,
      codigo_barras_tributavel: gtin,
      ...(discounts[index] > 0
        ? { valor_desconto: centsToDecimal(discounts[index]) }
        : {}),
      ...(others[index] > 0
        ? { valor_outras_despesas: centsToDecimal(others[index]) }
        : {}),
      icms_origem: String(item.codes.origin),
      icms_situacao_tributaria: String(
        simples ? item.codes.csosn : item.codes.cstIcms,
      ),
      ...(ibsCbs
        ? {
            ibs_cbs_situacao_tributaria: cstIbsCbs,
            ibs_cbs_classificacao_tributaria: String(item.codes.cClassTrib),
          }
        : {}),
    };
  });

  const formas: FocusNfcePayment[] = money
    .filter((payment) => payment.cents > 0)
    .map((payment) => ({
      forma_pagamento: payment.tPag,
      valor_pagamento: centsToDecimal(payment.cents + payment.changeCents),
      ...(payment.group ?? {}),
    }));
  const changeCents = money.reduce(
    (acc, payment) => acc + (payment.cents > 0 ? payment.changeCents : 0),
    0,
  );

  const body: FocusNfceBody = {
    cnpj_emitente: emitter.cnpj,
    data_emissao: issuedAtForState(sale.issuedAt, emitter.state),
    natureza_operacao: NATUREZA,
    presenca_comprador: String(presenceIndicator),
    // So salao e link proprio chegam aqui (o iFood e recusado no comeco):
    // entrega sem intermediador (indIntermed 0).
    ...(delivery ? { indicador_intermediario: '0' } : {}),
    modalidade_frete: '9',
    local_destino: '1',
    ...recipient,
    items: bodyItems,
    formas_pagamento: formas,
    ...(changeCents > 0 ? { valor_troco: centsToDecimal(changeCents) } : {}),
  };

  return {
    body,
    totalCents,
    presenceIndicator,
    recipientTaxId: taxId,
    adjustments,
  };
}
