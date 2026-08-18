import { tc } from '../card-strings.ts';
import type { OnlineCardPolicy } from './online-payment.ts';

/**
 * O CARTÃO, ANTES DE SER CIFRADO — regra pura, fora da tela.
 *
 * Este módulo é a única coisa nesta loja que enxerga os dígitos do cartão, e
 * ele os enxerga SEM GUARDAR: toda função aqui recebe os campos, devolve uma
 * resposta e esquece. Não há `let` de módulo, não há cache, não há telemetria.
 *
 * Ele é puro pelo mesmo motivo que `checkout-rules.ts` é: `apps/menu` não tem
 * renderizador de DOM nos testes e o gate de navegador do repositório sobe
 * `apps/web`, não esta loja. Uma validação escrita dentro do `.tsx` seria uma
 * validação que nenhum comando desta casa consegue conferir — e o erro aqui
 * não é cosmético: um Luhn frouxo manda o cliente digitar tudo, esperar o
 * round-trip e levar uma recusa que a tela podia ter evitado antes do primeiro
 * byte.
 *
 * NADA DAQUI VAI PARA O SERVIDOR. A saída deste módulo alimenta o formulário e
 * o `encryptCard` do provedor; o que cruza a rede é só o blob (ver
 * `state/card-tokenization.ts`).
 */

export type CardBrand =
  | 'visa'
  | 'mastercard'
  | 'amex'
  | 'elo'
  | 'hipercard'
  | 'diners'
  | 'unknown';

export type BrandShape = {
  brand: CardBrand;
  /** Comprimentos de PAN aceitos por esta bandeira. */
  panLengths: readonly number[];
  /** Dígitos do código de segurança. Amex é 4; o resto, 3. */
  cvcLength: number;
  /** Onde o cursor deve pôr espaço, para o número ficar legível ao digitar. */
  groups: readonly number[];
};

const SHAPES: readonly BrandShape[] = Object.freeze([
  {
    brand: 'amex',
    panLengths: [15],
    cvcLength: 4,
    // O Amex não é 4-4-4-4, é 4-6-5. Agrupar errado faz o cliente achar que
    // digitou errado e apagar tudo — e é o único cartão em que isso acontece.
    groups: [4, 6, 5],
  },
  { brand: 'diners', panLengths: [14], cvcLength: 3, groups: [4, 6, 4] },
  { brand: 'visa', panLengths: [16], cvcLength: 3, groups: [4, 4, 4, 4] },
  { brand: 'mastercard', panLengths: [16], cvcLength: 3, groups: [4, 4, 4, 4] },
  { brand: 'elo', panLengths: [16], cvcLength: 3, groups: [4, 4, 4, 4] },
  { brand: 'hipercard', panLengths: [16], cvcLength: 3, groups: [4, 4, 4, 4] },
  { brand: 'unknown', panLengths: [16], cvcLength: 3, groups: [4, 4, 4, 4] },
]);

function shapeOf(brand: CardBrand): BrandShape {
  return SHAPES.find((shape) => shape.brand === brand) ?? SHAPES[SHAPES.length - 1];
}

/** `4111 1111` -> `41111111`. Aceita o que o cliente colou do app do banco. */
export function cardDigits(value: string): string {
  return value.replace(/\D+/g, '');
}

function inRange(digits: string, length: number, from: number, to: number) {
  if (digits.length < length) return false;
  const prefix = Number(digits.slice(0, length));
  return prefix >= from && prefix <= to;
}

/**
 * A BANDEIRA, pelo começo do número.
 *
 * Serve a duas coisas concretas e a nenhuma decoração: quantos dígitos o CVV
 * tem (o Amex tem quatro, e um campo de três recusa em silêncio um cartão bom)
 * e como agrupar o número enquanto se digita.
 *
 * `unknown` NÃO bloqueia: bandeiras regionais nascem toda hora, e recusar um
 * cartão porque a nossa tabela de prefixos está velha é perder uma venda por
 * causa de uma lista. Quem decide de verdade é o emissor.
 */
export function detectBrand(value: string): CardBrand {
  const digits = cardDigits(value);
  if (digits.length < 2) return 'unknown';
  if (/^3[47]/.test(digits)) return 'amex';
  if (/^3(?:0[0-5]|[68])/.test(digits)) return 'diners';
  if (/^(?:606282|3841)/.test(digits)) return 'hipercard';
  // O Elo compartilha faixa com Visa/Master e é resolvido por prefixo
  // explícito; por isso ele vem ANTES dos dois na ordem de teste.
  if (
    /^(?:4011(?:78|79)|43(?:1274|8935)|45(?:1416|7393|763[12])|50(?:4175|67[0-7][0-9]|9[0-9]{3})|627780|63(?:6297|6368)|650[0-9]{3}|6516[5-7][0-9]|6550[0-1][0-9])/.test(
      digits,
    )
  ) {
    return 'elo';
  }
  if (/^4/.test(digits)) return 'visa';
  if (
    /^5[1-5]/.test(digits) ||
    inRange(digits, 6, 222100, 272099)
  ) {
    return 'mastercard';
  }
  return 'unknown';
}

export function brandShape(value: string): BrandShape {
  return shapeOf(detectBrand(value));
}

/**
 * O dígito verificador do cartão (Luhn).
 *
 * Pega o erro de digitação — que é a causa de quase toda recusa "inexplicável"
 * — sem gastar uma ida ao provedor e sem contar nada a ninguém sobre o cartão.
 */
export function passesLuhn(value: string): boolean {
  const digits = cardDigits(value);
  if (digits.length < 12) return false;
  let sum = 0;
  let double = false;
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    let digit = digits.charCodeAt(index) - 48;
    if (double) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    double = !double;
  }
  return sum % 10 === 0;
}

/** Agrupa enquanto se digita, respeitando o 4-6-5 do Amex. */
export function maskCardNumber(value: string): string {
  const shape = brandShape(value);
  const max = Math.max(...shape.panLengths);
  const digits = cardDigits(value).slice(0, max);
  const out: string[] = [];
  let cursor = 0;
  for (const size of shape.groups) {
    if (cursor >= digits.length) break;
    out.push(digits.slice(cursor, cursor + size));
    cursor += size;
  }
  if (cursor < digits.length) out.push(digits.slice(cursor));
  return out.join(' ');
}

/**
 * `MM/AA` enquanto se digita.
 *
 * A barra entra sozinha depois do mês porque digitar `/` num teclado numérico
 * de celular exige trocar de teclado — e é exatamente aí que metade das
 * pessoas desiste do campo.
 */
export function maskExpiry(value: string): string {
  const digits = cardDigits(value).slice(0, 4);
  if (digits.length <= 2) {
    // `3` só pode ser março: completar para `03/` poupa um toque e evita o
    // `3/` que o cliente lê como mês inválido.
    if (digits.length === 1 && Number(digits) > 1) return `0${digits}/`;
    return digits;
  }
  return `${digits.slice(0, 2)}/${digits.slice(2)}`;
}

export function maskTaxId(value: string): string {
  const digits = cardDigits(value).slice(0, 11);
  const parts = [digits.slice(0, 3), digits.slice(3, 6), digits.slice(6, 9)]
    .filter((part) => part.length > 0)
    .join('.');
  return digits.length > 9 ? `${parts}-${digits.slice(9)}` : parts;
}

/**
 * A validade, contra um relógio INJETADO.
 *
 * `now` é parâmetro e não `new Date()` interno porque um teste de expiração
 * que depende do dia em que roda é um teste que passa a reprovar sozinho em
 * algum janeiro. O ano de dois dígitos vira 20xx: cartão com validade em 2099
 * não existe, e em 1999 muito menos.
 */
export function expiryState(
  value: string,
  now: Date,
): 'ok' | 'malformed' | 'past' {
  const digits = cardDigits(value);
  if (digits.length !== 4) return 'malformed';
  const month = Number(digits.slice(0, 2));
  const year = 2000 + Number(digits.slice(2));
  if (!Number.isInteger(month) || month < 1 || month > 12) return 'malformed';
  // O cartão vale até o ÚLTIMO dia do mês impresso — recusar no dia 1º
  // custaria um mês inteiro de validade de todo cliente.
  const expiresAfter = new Date(Date.UTC(year, month, 1));
  const today = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  return today.getTime() < expiresAfter.getTime() ? 'ok' : 'past';
}

/**
 * O CPF, com os dois dígitos verificadores.
 *
 * Não é rigor por rigor: o emissor confere o CPF contra o cartão, e um dígito
 * trocado volta como RECUSA — indistinguível, para o cliente, de "sem limite".
 * Conferir aqui transforma uma recusa misteriosa num campo vermelho com o
 * cursor dentro.
 */
export function isValidTaxId(value: string): boolean {
  const digits = cardDigits(value);
  if (digits.length !== 11) return false;
  // `111.111.111-11` passa na conta dos verificadores e não é CPF de ninguém.
  if (/^(\d)\1{10}$/.test(digits)) return false;
  for (const size of [9, 10]) {
    let sum = 0;
    for (let index = 0; index < size; index += 1) {
      sum += (digits.charCodeAt(index) - 48) * (size + 1 - index);
    }
    const rest = (sum * 10) % 11 % 10;
    if (rest !== digits.charCodeAt(size) - 48) return false;
  }
  return true;
}

/** O nome impresso: duas palavras é o mínimo que um cartão traz. */
export function isValidHolder(value: string): boolean {
  const clean = value.trim().replace(/\s+/g, ' ');
  return clean.length >= 5 && clean.includes(' ');
}

export type CardFields = {
  number: string;
  expiry: string;
  cvc: string;
  holder: string;
  taxId: string;
};

export type CardField = keyof CardFields;

export const EMPTY_CARD_FIELDS: CardFields = Object.freeze({
  number: '',
  expiry: '',
  cvc: '',
  holder: '',
  taxId: '',
});

/**
 * O PRIMEIRO campo inválido, na ordem em que ele aparece na tela.
 *
 * Um só, e não a lista inteira, pela mesma razão do `submitBlock` do checkout:
 * pintar cinco erros de uma vez faz o cliente reler o formulário todo, e o
 * foco só cabe em um lugar. A ordem é a visual — acusar o CPF de um cartão
 * cujo número está errado é mandar corrigir a coisa errada.
 */
export function cardFieldError(
  fields: CardFields,
  now: Date,
): { field: CardField; message: string } | null {
  const digits = cardDigits(fields.number);
  const shape = brandShape(fields.number);
  if (!shape.panLengths.includes(digits.length) || !passesLuhn(digits)) {
    return { field: 'number', message: tc.errorNumber };
  }
  const expiry = expiryState(fields.expiry, now);
  if (expiry === 'malformed') {
    return { field: 'expiry', message: tc.errorExpiry };
  }
  if (expiry === 'past') {
    return { field: 'expiry', message: tc.errorExpiryPast };
  }
  if (cardDigits(fields.cvc).length !== shape.cvcLength) {
    return { field: 'cvc', message: tc.errorCvc(shape.cvcLength) };
  }
  if (!isValidHolder(fields.holder)) {
    return { field: 'holder', message: tc.errorHolder };
  }
  if (!isValidTaxId(fields.taxId)) {
    return { field: 'taxId', message: tc.errorTaxId };
  }
  return null;
}

export type Installment = {
  count: number;
  /** Valor de CADA parcela, já arredondado para centavo. */
  amountCents: number;
  /** Soma das parcelas. Igual ao total: esta loja não repassa juros. */
  totalCents: number;
};

/**
 * AS PARCELAS QUE ESTA LOJA OFERECE PARA ESTE VALOR.
 *
 * Duas regras, e as duas são da filial e não do banco:
 *
 *   - o teto de parcelas (`maxInstallments`);
 *   - o piso por parcela (`minInstallmentCents`). Sem ele, um pedido de R$ 60
 *     apareceria como "12x de R$ 5,00" — o que custa à loja doze tarifas de
 *     antecipação para receber sessenta reais.
 *
 * NÃO HÁ JUROS. Toda parcela oferecida aqui soma exatamente o total, e é por
 * isso que `totalCents` existe no tipo: no dia em que a loja repassar juros, a
 * tela vai precisar mostrar o total DAQUELA opção, e um campo que não existe é
 * um número que alguém calcula na hora, errado. A sobra da divisão vai na
 * PRIMEIRA parcela, que é a convenção do mercado — e a única que não deixa o
 * cliente pagando um centavo a mais no fim.
 */
export function installmentPlan(
  totalCents: number,
  policy: Pick<OnlineCardPolicy, 'maxInstallments' | 'minInstallmentCents'>,
): Installment[] {
  const total = Math.max(0, Math.trunc(totalCents));
  const out: Installment[] = [];
  const max = Math.max(1, Math.trunc(policy.maxInstallments));
  const floor = Math.max(0, Math.trunc(policy.minInstallmentCents));
  for (let count = 1; count <= max; count += 1) {
    const base = Math.floor(total / count);
    // A vista nunca some, mesmo abaixo do piso: o piso governa o
    // PARCELAMENTO, e travar o pagamento inteiro por causa dele seria recusar
    // o pedido pequeno de uma loja que aceita cartão.
    if (count > 1 && (base < floor || base <= 0)) break;
    out.push({
      count,
      amountCents: count === 1 ? total : base,
      totalCents: total,
    });
  }
  return out;
}

/** A opção escolhida continua existindo depois de o total mudar? */
export function coerceInstallments(
  chosen: number,
  plan: readonly Installment[],
): number {
  return plan.some((option) => option.count === chosen) ? chosen : 1;
}
