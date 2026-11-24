/**
 * `t` das telas e `say`, que transforma a frase de um modelo puro
 * (`{ key, vars }`, com `{ key }` aninhado para outro texto do catalogo) no
 * texto final.
 */
import type { TextVars } from "../contract";
import { defineTexts } from "../i18n";
import pt from "./texts.pt-BR";

export type ScreenKey = keyof typeof pt & string;

export const t = defineTexts(pt, () => import("./texts.en-US"));

type PhraseVar = string | number | { key: string; vars?: Record<string, PhraseVar> };
export type Phrase = { key: string; vars?: Record<string, PhraseVar> };

/** Frase de modelo -> texto. Chave que nao existe aparece crua (o teste dos modelos pega). */
export function say(phrase: Phrase | null | undefined): string {
  if (!phrase) return "";
  const vars: TextVars = {};
  for (const [name, value] of Object.entries(phrase.vars ?? {})) {
    vars[name] = typeof value === "object" ? say(value) : value;
  }
  return t(phrase.key as ScreenKey, vars);
}
