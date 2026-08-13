import type { Regionalization } from '@restaurant-os/money-core';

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
