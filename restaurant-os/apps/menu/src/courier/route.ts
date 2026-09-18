/**
 * A ROTA DO PORTAL — `/pedir/e/<token>` — lida do caminho, e so dele.
 *
 * Modulo minusculo e puro para `main.ts` (que toca `document`) nao ser o dono
 * da regra: o formato do token e o mesmo que `serve.mjs` (`COURIER_PATH`) e
 * `api.ts` (`RUN_TOKEN_PATTERN`) reconhecem, e um teste prende os tres.
 *
 * O caminho e `/pedir/e/` de proposito: um slug de loja tem no minimo tres
 * caracteres (`state/steps.ts`), entao `e` nunca colide com um restaurante.
 * A caixa do token e preservada — ele e credencial, nao slug.
 */

import { RUN_TOKEN_PATTERN } from "./api.ts";

export const COURIER_PATH = /^\/pedir\/e\/([A-Za-z0-9_-]{16,128})\/?$/;

export function tokenFromPath(pathname: string): string | null {
  const token = COURIER_PATH.exec(pathname)?.[1] ?? null;
  return token && RUN_TOKEN_PATTERN.test(token) ? token : null;
}
