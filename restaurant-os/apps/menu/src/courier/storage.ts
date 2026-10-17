/**
 * O que o portal guarda NO APARELHO — preferencias e contato da filial.
 *
 *   1. A escolha de compartilhar posicao ("ligado"/"desligado"). E o
 *      consentimento do entregador; sem ele gravado como "on", nenhuma
 *      posicao sai. Nunca a posicao em si.
 *   2. Nome e telefone da FILIAL da ultima abertura valida, para a tela de
 *      link vencido poder dizer para quem ligar — o 404 e uniforme e nao
 *      traz nada. Nada da rota, nenhum cliente, nenhum token.
 *   3. O aplicativo de navegacao preferido: google ou waze, sem destino.
 *
 * `localStorage` pode nao existir (aba anonima, armazenamento bloqueado) ou
 * lancar ao escrever: toda leitura e escrita e cercada, e a pagina funciona
 * igual sem ele — so nao lembra.
 */

import type { BranchCache } from "./state.ts";
import { navigationApp, type NavigationApp } from "./navigation.ts";

export type MemoryStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export const CONSENT_KEY = "courier:position:v1";
export const BRANCH_KEY = "courier:branch:v1";
export const NAVIGATION_KEY = "courier:navigation:v1";

/** Only the app preference, never the destination, credential or current run. */
export function readNavigationApp(
  store: MemoryStore | null,
): NavigationApp | null {
  try {
    return navigationApp(store?.getItem(NAVIGATION_KEY));
  } catch {
    return null;
  }
}

export function writeNavigationApp(
  store: MemoryStore | null,
  app: NavigationApp | null,
): void {
  try {
    if (app) store?.setItem(NAVIGATION_KEY, app);
    else store?.removeItem(NAVIGATION_KEY);
  } catch {
    // The application keeps the preference in memory when storage is unavailable.
  }
}

/**
 * AS SAIDAS JA CONFERIDAS NESTE APARELHO (Portal v2): a chave de cada saida
 * em que ele tocou "Conferi tudo, vou sair" — identificadores de corrida ou
 * de entrega, nunca cliente, endereco ou token. Sem armazenamento, a
 * conferencia volta a aparecer numa saida sem nenhum toque, e e so isso.
 */
export const DEPARTED_KEY = "courier:departed:v1";

export function readDeparted(store: MemoryStore | null): string[] {
  try {
    const raw = store?.getItem(DEPARTED_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed
          .filter(
            (key): key is string =>
              typeof key === "string" && /^[A-Za-z0-9_:.|-]{1,400}$/.test(key),
          )
          .slice(-20)
      : [];
  } catch {
    return [];
  }
}

export function writeDeparted(
  store: MemoryStore | null,
  keys: readonly string[],
): void {
  try {
    store?.setItem(DEPARTED_KEY, JSON.stringify(keys.slice(-20)));
  } catch {
    /* sem armazenamento: a conferencia vale so enquanto a pagina estiver aberta */
  }
}

/** O cache da filial vence junto com o link (30 dias). */
export const BRANCH_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function defaultStore(): MemoryStore | null {
  try {
    const store = globalThis.localStorage;
    return store ?? null;
  } catch {
    return null;
  }
}

export function readConsent(store: MemoryStore | null): boolean {
  try {
    return store?.getItem(CONSENT_KEY) === "on";
  } catch {
    return false;
  }
}

export function writeConsent(store: MemoryStore | null, on: boolean): void {
  try {
    if (on) store?.setItem(CONSENT_KEY, "on");
    else store?.removeItem(CONSENT_KEY);
  } catch {
    /* sem armazenamento: a escolha vale so enquanto a pagina estiver aberta */
  }
}

export function readBranchCache(
  store: MemoryStore | null,
  nowMs: number = Date.now(),
): BranchCache | null {
  try {
    const raw = store?.getItem(BRANCH_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const record = parsed as Record<string, unknown>;
    if (typeof record.name !== "string" || !record.name.trim()) return null;
    if (
      typeof record.savedAt !== "number" ||
      nowMs - record.savedAt > BRANCH_CACHE_TTL_MS
    ) {
      return null;
    }
    return {
      name: record.name,
      phone:
        typeof record.phone === "string" && record.phone.trim()
          ? record.phone
          : null,
    };
  } catch {
    return null;
  }
}

export function writeBranchCache(
  store: MemoryStore | null,
  branch: BranchCache,
  nowMs: number = Date.now(),
): void {
  try {
    store?.setItem(
      BRANCH_KEY,
      JSON.stringify({
        name: branch.name,
        phone: branch.phone,
        savedAt: nowMs,
      }),
    );
  } catch {
    /* sem armazenamento: a tela de vencido fica sem telefone, como previsto */
  }
}
