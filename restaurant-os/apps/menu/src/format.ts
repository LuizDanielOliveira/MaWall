/**
 * Formatação de entrada do cliente: telefone e dinheiro digitado.
 *
 * `money` continua vivendo em `strings.ts`, onde já estava, e é reexportado
 * daqui para os componentes novos terem um import só. Duas implementações de
 * moeda seria o caminho mais curto para a sacola e o checkout mostrarem
 * arredondamentos diferentes do mesmo total.
 */
export { money } from './strings';

/** Só os dígitos, para telefone e valores digitados. */
export function digitsOf(value: string): string {
  return value.replace(/\D/g, '');
}

/**
 * Máscara de celular brasileiro aplicada enquanto digita.
 *
 * Formata o que já existe sem nunca descartar dígito: uma máscara que apaga o
 * excesso faz o cliente perder o último número colado da agenda e não entender
 * por quê.
 */
export function maskPhone(value: string): string {
  const digits = digitsOf(value).slice(0, 11);
  if (digits.length <= 2) return digits;
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
}

/** Celular válido: DDD + 8 ou 9 dígitos. */
export function isValidPhone(value: string): boolean {
  const digits = digitsOf(value);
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

/**
 * Converte o que o cliente digitou em centavos.
 *
 * Aceita "50", "50,00" e "R$ 50,00" — as três formas que aparecem quando se
 * pede "troco para quanto?". Devolve null quando não dá para entender, em vez
 * de zero: zero seria "não preciso de troco", que é outra resposta.
 */
export function parseMoneyToCents(value: string): number | null {
  const cleaned = value.replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}\b)/g, '');
  if (!cleaned) return null;
  const normalized = cleaned.replace(',', '.');
  const parsed = Number.parseFloat(normalized);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.round(parsed * 100);
}
