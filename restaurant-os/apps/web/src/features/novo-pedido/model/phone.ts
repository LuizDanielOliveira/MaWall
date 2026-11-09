/*
 * TELEFONE DO CLIENTE: colar do WhatsApp ("+55 15 99812-4410"), digitar com
 * ou sem DDD, e letras que vao para o Nome (M5: o nome digitado no Telefone
 * nunca some). O DDD padrao so entra quando a filial tem um confiavel (Q8b);
 * sem ele nada e preenchido por conta propria.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */
import { onlyDigits } from "./rules";

/** Tira +55/55 de numero completo, o zero de operadora e corta em 11. */
export function normalizePhone(raw: string, defaultDdd: string | null = null): string {
  let digits = onlyDigits(raw);
  if (digits.length >= 12 && digits.startsWith("55")) digits = digits.slice(2);
  if (digits.length >= 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (defaultDdd && (digits.length === 8 || digits.length === 9)) {
    digits = defaultDdd + digits;
  }
  return digits.slice(0, 11);
}

/** (15) 99812-4410 enquanto digita; vazio fica vazio. */
export function formatPhone(value: string): string {
  const digits = onlyDigits(value).slice(0, 11);
  if (!digits) return "";
  // O ") " so entra com o 3o digito: nenhum comprimento termina em
  // separador, entao Backspace no fim sempre apaga um digito (12).
  if (digits.length <= 2) return `(${digits}`;
  const ddd = digits.slice(0, 2);
  const rest = digits.slice(2);
  let body = rest;
  if (rest.length > 8) body = `${rest.slice(0, 5)}-${rest.slice(5)}`;
  else if (rest.length > 4) body = `${rest.slice(0, 4)}-${rest.slice(4)}`;
  return `(${ddd}) ${body}`;
}

/**
 * O que foi digitado (ou colado) no campo Telefone: digitos ficam no
 * telefone, letras vao para o nome. "Marcos" no Telefone vira o Nome.
 */
export function splitPhoneInput(raw: string): { phone: string; letters: string } {
  const text = String(raw ?? "");
  const letters = text.replace(/[0-9()+\-.\s]/g, "");
  if (!letters) return { phone: onlyDigits(text), letters: "" };
  return {
    phone: onlyDigits(text),
    letters: text.replace(/[0-9()+\-.]/g, "").replace(/\s+/g, " ").trim(),
  };
}

/** Parece telefone (para o que foi colado no Nome ir ao Telefone). */
export function looksLikePhone(raw: string): boolean {
  const text = String(raw ?? "").trim();
  return /^[+\d()\-.\s]+$/.test(text) && onlyDigits(text).length >= 8;
}

/**
 * "Maria Souza +55 15 99812-4410" colado no NOME (critico B3): as letras vao
 * para o Nome (depois do que ja havia), os digitos para o Telefone, como a
 * mesma colagem no Telefone ja fazia. `null` = colagem comum (sem telefone
 * junto, ou numero curto demais para ser um).
 */
export function splitNamePaste(current: string, pasted: string): { name: string; phone: string } | null {
  const split = splitPhoneInput(pasted);
  if (!split.letters || split.phone.length < 8) return null;
  const name = `${current}${current && !current.endsWith(" ") ? " " : ""}${split.letters}`.trimStart();
  return { name, phone: normalizePhone(split.phone) };
}

/**
 * Backspace logo depois de um separador ("-", ") ") no telefone formatado
 * (critico B4): apagar so o separador nao muda os digitos, o campo voltava
 * igual e o cursor pulava para o fim. Aqui apaga o digito ANTES do separador
 * e diz onde o cursor fica (depois de quantos digitos). `null` = Backspace
 * comum (o navegador cuida).
 */
export function backspaceOverSeparator(
  value: string,
  caret: number,
): { digits: string; caretDigits: number } | null {
  if (caret <= 0 || /\d/.test(value[caret - 1] ?? "")) return null;
  let at = caret;
  while (at > 0 && !/\d/.test(value[at - 1])) at -= 1;
  if (at === 0) return null;
  const before = onlyDigits(value.slice(0, at)).length;
  const digits = onlyDigits(value);
  return { digits: digits.slice(0, before - 1) + digits.slice(before), caretDigits: before - 1 };
}

/** A posicao no texto formatado logo depois de `count` digitos. */
export function caretAfterDigits(formatted: string, count: number): number {
  if (count <= 0) return formatted.startsWith("(") ? 1 : 0;
  let seen = 0;
  for (let index = 0; index < formatted.length; index += 1) {
    if (/\d/.test(formatted[index])) seen += 1;
    if (seen === count) return index + 1;
  }
  return formatted.length;
}
