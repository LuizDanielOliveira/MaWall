import type { KeyboardEvent } from "react";
import { backspaceOverSeparator, caretAfterDigits, formatPhone } from "../model/phone";

/*
 * Teclas do telefone formatado. Mora fora de `bits.tsx` porque arquivo de
 * componente so exporta componente (fast refresh). Comentario sem acento
 * (catraca de i18n).
 */

/**
 * Backspace no telefone formatado logo depois de "-" ou ") " (B4): apaga o
 * digito antes do separador e deixa o cursor ali, em vez de nao apagar nada e
 * pular para o fim. `apply` recebe os digitos novos. Devolve se cuidou da
 * tecla (o chamador para por ai).
 */
export function phoneBackspace(event: KeyboardEvent<HTMLInputElement>, apply: (digits: string) => void): boolean {
  if (event.key !== "Backspace" || event.ctrlKey || event.metaKey || event.altKey) return false;
  const input = event.currentTarget;
  if (input.selectionStart !== input.selectionEnd) return false;
  const cut = backspaceOverSeparator(input.value, input.selectionStart ?? 0);
  if (!cut) return false;
  event.preventDefault();
  apply(cut.digits);
  const caret = caretAfterDigits(formatPhone(cut.digits), cut.caretDigits);
  requestAnimationFrame(() => {
    if (document.activeElement === input) input.setSelectionRange(caret, caret);
  });
  return true;
}
