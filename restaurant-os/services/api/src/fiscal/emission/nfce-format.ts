import type { BrazilianState } from '../fiscal-profile-rules';

/**
 * OS NUMEROS E TEXTOS DA NFC-e NO FORMATO DA FOCUS NFe (nota fiscal, F3).
 *
 * Funcoes puras, sem provedor e sem banco. Dinheiro da casa e CENTAVO
 * inteiro; a nota leva reais em TEXTO com duas casas ("79.00"), como os
 * exemplos da referencia. A conversao e aritmetica de texto, nunca ponto
 * flutuante: `cents / 100` erra em alguns valores e `toFixed` esconde.
 *
 * Rateio (desconto e outras despesas por item) e por maior resto, com
 * BigInt: peso e total ate R$ 1 milhao em centavos multiplicados passam do
 * inteiro exato do JavaScript.
 */

export class NfceFormatError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = 'NfceFormatError';
  }
}

/** Centavos -> reais em texto com duas casas: 7900 -> "79.00", 0 -> "0.00". */
export function centsToDecimal(cents: number): string {
  if (!Number.isSafeInteger(cents) || cents < 0) {
    throw new NfceFormatError('Valor da nota precisa ser centavo inteiro.');
  }
  const digits = String(cents).padStart(3, '0');
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

/** Quantidade inteira com as quatro casas do leiaute: 2 -> "2.0000". */
export function quantityToDecimal(quantity: number): string {
  if (!Number.isSafeInteger(quantity) || quantity <= 0) {
    throw new NfceFormatError('Quantidade precisa ser inteiro positivo.');
  }
  return `${quantity}.0000`;
}

/** Casas do valor unitario no leiaute (vUnCom: ate 10). */
const UNIT_PRICE_DECIMALS = 10;

/**
 * O VALOR UNITARIO a partir do total da linha e da quantidade.
 *
 * O total da linha e o que a conta cobrou; o unitario e derivado dele, para
 * que `quantidade x unitario` caia dentro da tolerancia de 1 centavo da SEFAZ
 * (rejeicao 629) mesmo quando o total nao divide pela quantidade (R$ 10,00
 * em 3 vira 3.3333333333). Arredonda na decima casa, metade para cima, e
 * nunca mostra menos de duas casas.
 */
export function unitPriceToDecimal(
  totalCents: number,
  quantity: number,
): string {
  if (!Number.isSafeInteger(totalCents) || totalCents < 0) {
    throw new NfceFormatError('Total da linha precisa ser centavo inteiro.');
  }
  if (!Number.isSafeInteger(quantity) || quantity <= 0) {
    throw new NfceFormatError('Quantidade precisa ser inteiro positivo.');
  }
  // reais = total / (quantidade * 100), em inteiro escalado por 10^10.
  const scale = 10n ** BigInt(UNIT_PRICE_DECIMALS);
  const numerator = BigInt(totalCents) * scale;
  const denominator = BigInt(quantity) * 100n;
  let scaled = numerator / denominator;
  if ((numerator % denominator) * 2n >= denominator) scaled += 1n;
  const integer = scaled / scale;
  const fraction = (scaled % scale)
    .toString()
    .padStart(UNIT_PRICE_DECIMALS, '0')
    .replace(/0+$/u, '')
    .padEnd(2, '0');
  return `${integer}.${fraction}`;
}

/**
 * RATEIO por maior resto: divide `total` entre os pesos, na proporcao, e o
 * centavo que sobra vai para o maior resto (empate: o primeiro). A soma das
 * partes e sempre `total`, e nenhuma parte passa do proprio peso quando
 * `total` nao passa da soma dos pesos.
 */
export function apportionCents(total: number, weights: number[]): number[] {
  if (!Number.isSafeInteger(total) || total < 0) {
    throw new NfceFormatError('Valor do rateio precisa ser centavo inteiro.');
  }
  if (weights.some((weight) => !Number.isSafeInteger(weight) || weight < 0)) {
    throw new NfceFormatError('Peso do rateio precisa ser centavo inteiro.');
  }
  const sum = weights.reduce((acc, weight) => acc + BigInt(weight), 0n);
  if (total === 0) return weights.map(() => 0);
  if (sum === 0n) {
    throw new NfceFormatError('Rateio sem peso para dividir.');
  }
  const shares = weights.map((weight) => {
    const product = BigInt(total) * BigInt(weight);
    return { base: product / sum, remainder: product % sum };
  });
  let left =
    BigInt(total) - shares.reduce((acc, share) => acc + share.base, 0n);
  const order = shares
    .map((share, index) => ({ index, remainder: share.remainder }))
    .sort((a, b) =>
      a.remainder === b.remainder
        ? a.index - b.index
        : a.remainder > b.remainder
          ? -1
          : 1,
    );
  const result = shares.map((share) => share.base);
  for (const { index } of order) {
    if (left === 0n) break;
    result[index] += 1n;
    left -= 1n;
  }
  return result.map((share) => Number(share));
}

/**
 * O FUSO de cada UF, em minutos: a Focus exige `data_emissao` com fuso e ate
 * 5 minutos do agora, e a SEFAZ confere a hora local da UF do emitente.
 * O Brasil nao tem horario de verao desde 2019. Fernando de Noronha (-02) e o
 * oeste do Amazonas (-05) ficam com o fuso da capital da UF.
 */
const STATE_UTC_OFFSET_MINUTES: Partial<Record<BrazilianState, number>> = {
  AC: -300,
  AM: -240,
  MT: -240,
  MS: -240,
  RO: -240,
  RR: -240,
};

export function stateUtcOffsetMinutes(state: BrazilianState): number {
  return STATE_UTC_OFFSET_MINUTES[state] ?? -180;
}

/** `2026-10-16T20:15:00-03:00`: a hora local da UF, com o fuso escrito. */
export function issuedAtForState(at: Date, state: BrazilianState): string {
  if (!(at instanceof Date) || Number.isNaN(at.getTime())) {
    throw new NfceFormatError('Data de emissao invalida.');
  }
  const offset = stateUtcOffsetMinutes(state);
  const local = new Date(at.getTime() + offset * 60_000);
  const pad = (value: number) => String(value).padStart(2, '0');
  const sign = offset < 0 ? '-' : '+';
  const abs = Math.abs(offset);
  return (
    `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-` +
    `${pad(local.getUTCDate())}T${pad(local.getUTCHours())}:` +
    `${pad(local.getUTCMinutes())}:${pad(local.getUTCSeconds())}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}

/** O ultimo caractere que o TString do leiaute aceita (Latin-1, U+00FF). */
const LATIN1_MAX = 0xff;

/**
 * Os caracteres de cardapio fora do Latin-1 que tem troca obvia. O resto
 * passa pela decomposicao (NFKD: "s" com caron vira "s", a ligadura "fi"
 * vira "fi") e o que ainda sobrar fora (emoji, seletor de variacao) sai.
 * O simbolo de marca (TM) sai inteiro: a decomposicao o grudaria no nome.
 */
const TRANSLITERATION: ReadonlyMap<string, string> = new Map([
  ['\u2018', "'"],
  ['\u2019', "'"],
  ['\u201a', "'"],
  ['\u201b', "'"],
  ['\u2032', "'"],
  ['\u201c', '"'],
  ['\u201d', '"'],
  ['\u201e', '"'],
  ['\u201f', '"'],
  ['\u2033', '"'],
  ['\u2010', '-'],
  ['\u2011', '-'],
  ['\u2012', '-'],
  ['\u2013', '-'],
  ['\u2014', '-'],
  ['\u2015', '-'],
  ['\u2212', '-'],
  ['\u2022', '-'],
  ['\u2026', '...'],
  // Sem decomposicao no Unicode: a troca e explicita.
  ['\u0141', 'L'],
  ['\u0142', 'l'],
  ['\u0152', 'OE'],
  ['\u0153', 'oe'],
  ['\u2122', ''],
  ['\u2120', ''],
]);

function latin1(char: string): string {
  if ((char.codePointAt(0) ?? 0) <= LATIN1_MAX) return char;
  const known = TRANSLITERATION.get(char);
  if (known !== undefined) return known;
  return [...char.normalize('NFKD')]
    .filter((part) => (part.codePointAt(0) ?? 0) <= LATIN1_MAX)
    .join('');
}

/**
 * Texto livre que vai para a nota (descricao do item, codigo do produto, nome
 * e endereco do destinatario, justificativa): sem caractere de controle, so
 * Latin-1 (o TString do leiaute, `tiposBasico_v4.00.xsd`, recusa o resto no
 * schema, rejeicao 225), espaco simples, aparado e cortado no limite do
 * leiaute. Aspas curvas, travessao e reticencias viram o equivalente simples;
 * emoji e o que nao tem troca saem. `null` quando nao sobra nada.
 */
export function nfceText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const clean = [...value.replace(/\p{Cc}/gu, ' ').normalize('NFC')]
    .map(latin1)
    .join('')
    .replace(/\p{Cc}/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (clean.length === 0) return null;
  return [...clean].slice(0, max).join('').trim();
}
