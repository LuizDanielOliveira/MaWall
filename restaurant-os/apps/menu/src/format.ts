import type { Regionalization } from '@restaurant-os/money-core';
import { assertTimeZone } from '@restaurant-os/money-core';

export {
  MAX_MONEY_INPUT_CENTS,
  MAX_PUBLIC_ORDER_CENTS,
  formatMoney as money,
  parseMoney,
} from '@restaurant-os/money-core';

export type MoneyRegionalization = Pick<
  Regionalization,
  'locale' | 'currency'
>;

let decimalLocale: string | undefined;
let decimalFormatter: Intl.NumberFormat | undefined;

/** Ratings and distances share one decimal presentation; currency stays in money-core. */
export function formatDecimal(value: number, locale: string): string {
  if (!decimalFormatter || decimalLocale !== locale) {
    decimalFormatter = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
    decimalLocale = locale;
  }
  return decimalFormatter.format(value);
}

const DATE_FORMATS = {
  date: { day: '2-digit', month: '2-digit' },
  order: { weekday: 'short', day: '2-digit', month: '2-digit' },
  time: { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' },
  localTime: { hour: '2-digit', minute: '2-digit' },
  weekday: { weekday: 'long' },
  scheduledDay: { weekday: 'long', day: '2-digit', month: '2-digit' },
  calendar: { year: 'numeric', month: '2-digit', day: '2-digit' },
  scheduled: { weekday: 'long', day: 'numeric', month: 'short' },
  dateTime: { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' },
  year: { year: 'numeric' },
} satisfies Record<string, Intl.DateTimeFormatOptions>;
export type StoreDateStyle = keyof typeof DATE_FORMATS;
const dateFormatters = new Map<StoreDateStyle, { region: string; formatter: Intl.DateTimeFormat }>();

/** Each fixed preset retains only its most recent branch locale/zone. */
export function formatStoreDate(
  value: Date | number,
  store: { locale: string; timezone: string },
  style: StoreDateStyle = 'date',
): string {
  const region = `${store.locale}\u0000${store.timezone}`;
  let cached = dateFormatters.get(style);
  if (!cached || cached.region !== region) {
    cached = { region, formatter: new Intl.DateTimeFormat(store.locale, { ...DATE_FORMATS[style], timeZone: store.timezone }) };
    dateFormatters.set(style, cached);
  }
  return cached.formatter.format(value);
}

/** Preserve money-core's Date/fuso errors while reusing the presentation cache. */
export function formatStoreDateTime(
  value: Date,
  store: { locale: string; timezone: string },
  style: StoreDateStyle = 'date',
): string {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new RangeError('Invalid date.');
  }
  try {
    // A successful Intl construction validates the zone too. On failure retain
    // money-core's zone-before-locale precedence and its exact zone error.
    return formatStoreDate(value, store, style);
  } catch (error) {
    assertTimeZone(store.timezone);
    throw error;
  }
}

/** Só os dígitos, para telefone e valores digitados. */
export function digitsOf(value: string): string {
  return value.replace(/\D/g, '');
}

/**
 * Aceita colagem/autofill nacional ou E.164 e so depois aplica o teto local.
 * Cortar os primeiros 11 digitos antes de remover +55 transforma
 * `+55 11 98765-4321` em `55 11987-6543`, um telefone diferente.
 */
export function brazilPhoneDigits(value: string): string {
  const digits = digitsOf(value);
  const national =
    digits.startsWith('55') &&
    (value.trimStart().startsWith('+') ||
      digits.length === 12 ||
      digits.length === 13)
      ? digits.slice(2)
      : digits;
  return national.slice(0, 11);
}

/**
 * Máscara de celular brasileiro aplicada enquanto digita.
 *
 * Formata o que já existe sem nunca descartar dígito: uma máscara que apaga o
 * excesso faz o cliente perder o último número colado da agenda e não entender
 * por quê.
 */
export function maskPhone(value: string): string {
  const digits = brazilPhoneDigits(value);
  if (digits.length <= 2) return digits;
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
}

/** Celular válido: DDD + 8 ou 9 dígitos. */
export function isValidPhone(value: string): boolean {
  const digits = brazilPhoneDigits(value);
  return digits.length === 10 || digits.length === 11;
}

/**
 * Segundos de espera viram uma frase que o cliente consegue obedecer.
 *
 * Existe porque a tela dizia "aguarde alguns segundos" contra uma janela que
 * pode ser de dez minutos: o cliente esperava, tentava, falhava de novo e
 * desistia achando que o site estava quebrado. Arredonda para CIMA — prometer
 * menos do que o servidor vai cobrar reproduz o mesmo defeito em escala menor.
 */
export function describeWait(seconds: number): string {
  const safe = Math.max(1, Math.ceil(seconds));
  if (safe < 60) return `${safe} s`;
  const minutes = Math.ceil(safe / 60);
  return minutes === 1 ? '1 minuto' : `${minutes} minutos`;
}
