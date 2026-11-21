/**
 * AS CHAVES DE VENDA do cardapio (produto e sabor): o estado de cada escrita
 * em voo, a falha que a linha explica e a linha que sai do filtro com
 * animacao. Um armazem do modulo, lido por `useSyncExternalStore`: a lista da
 * aba e a folha do produto (pedacos diferentes) veem a MESMA chave.
 *
 * Regras:
 *  - OTIMISTA: a chave muda no toque; a tela mostra o alvo enquanto a escrita
 *    voa (`pendingTarget`). Um segundo toque com a escrita em voo nao faz nada.
 *  - Falhou: a chave volta (o alvo some) e a linha diz por que. A nova
 *    tentativa da MESMA intencao (mesmo alvo) repete a MESMA chave de
 *    idempotencia; intencao nova (o outro lado) ganha chave nova.
 *  - Deu certo: quem chama ja gravou a resposta do servidor no cache ANTES do
 *    alvo sumir (sem piscar o valor antigo). Se o filtro da lista nao aceita
 *    mais o item, ele fica marcado "saindo" por um instante (a animacao).
 *  - E diz O QUE FOI PARA CADA CANAL (onda F6): \`write\` devolve as linhas de
 *    \`channelNotes\` da resposta; a linha da lista e a folha mostram por uns
 *    segundos no proprio elemento ("Enviado ao iFood", "Na 99Food, mude pelo
 *    app"). Servidor antigo ou item sem loja de parceiro: nada.
 */
import { useSyncExternalStore } from "react";
import { ApiError } from "../../../lib/api-error";
import type { OwnerChannelNote } from "../../../lib/owner-menu-model";
import { writeFailure, type OwnerWriteFailure } from "../../../lib/owner-price-model";
import { ownerIntentKey } from "../../owner-api";

type Failure = { target: boolean; key: string; reason: OwnerWriteFailure };

/** Quanto a linha leva para sair do filtro (o CSS anima o mesmo tempo). */
export const LEAVE_MS = 320;
/** Quanto a explicacao da falha fica na linha. */
const FAILURE_MS = 8000;
/** Quanto o "para onde foi" fica na linha depois de gravar. */
export const NOTE_MS = 6000;

const pending = new Map<string, { target: boolean; key: string }>();
const failures = new Map<string, Failure>();
const notes = new Map<string, OwnerChannelNote[]>();
const leaving = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;

function emit() {
  version += 1;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Assina o armazem; devolve um numero que muda a cada mudanca (para `useMemo`). */
export function useMenuWrites(): number {
  return useSyncExternalStore(subscribe, () => version, () => version);
}

export const productWriteId = (productId: string) => `p:${productId}`;
export const flavorWriteId = (modifierId: string) => `m:${modifierId}`;

export function pendingTarget(id: string): boolean | undefined {
  return pending.get(id)?.target;
}

export function failureOf(id: string): OwnerWriteFailure | null {
  return failures.get(id)?.reason ?? null;
}

/** O que foi para cada canal na ultima troca que deu certo (ou `null`). */
export function notesOf(id: string): OwnerChannelNote[] | null {
  return notes.get(id) ?? null;
}

export function isLeaving(id: string): boolean {
  return leaving.has(id);
}

/** Os ids de produto que a lista mantem mesmo fora do filtro (em voo ou saindo). */
export function keptProductIds(): Set<string> {
  const out = new Set<string>();
  for (const id of [...pending.keys(), ...leaving]) {
    if (id.startsWith("p:")) out.add(id.slice(2));
  }
  return out;
}

const statusOf = (error: unknown) => (error instanceof ApiError ? error.status : 0);

/**
 * Uma troca de chave.
 *
 * @param id `productWriteId(...)` ou `flavorWriteId(...)`
 * @param target o estado pedido (true = a venda)
 * @param write grava no servidor COM a chave dada, poe a resposta no cache e
 *   devolve o que foi para cada canal (`channelNotes`)
 * @param leavesFilter depois de dar certo, o item sai do filtro da lista?
 * @returns `true` se gravou
 */
export async function runToggle(
  id: string,
  target: boolean,
  write: (idempotencyKey: string) => Promise<OwnerChannelNote[] | void>,
  leavesFilter?: () => boolean,
): Promise<boolean> {
  if (pending.has(id)) return false;
  const failed = failures.get(id);
  const key = failed && failed.target === target ? failed.key : ownerIntentKey();
  failures.delete(id);
  // A troca nova apaga o "para onde foi" da anterior (ele falava de outra).
  notes.delete(id);
  pending.set(id, { target, key });
  emit();
  let said: OwnerChannelNote[] | void;
  try {
    said = await write(key);
  } catch (error) {
    const failure = { target, key, reason: writeFailure(statusOf(error)) };
    failures.set(id, failure);
    pending.delete(id);
    emit();
    window.setTimeout(() => {
      if (failures.get(id) !== failure) return;
      failures.delete(id);
      emit();
    }, FAILURE_MS);
    return false;
  }
  if (leavesFilter?.()) {
    leaving.add(id);
    window.setTimeout(() => {
      leaving.delete(id);
      emit();
    }, LEAVE_MS);
  }
  if (said && said.length > 0) {
    const shown = said;
    notes.set(id, shown);
    window.setTimeout(() => {
      if (notes.get(id) !== shown) return;
      notes.delete(id);
      emit();
    }, NOTE_MS);
  }
  pending.delete(id);
  emit();
  return true;
}

/*
 * DE LA PARA CA: o toque em "tem o sabor X" na busca da aba abre o produto ja
 * com a busca de sabor preenchida. A folha le e limpa na abertura.
 */
let flavorHint: { productId: string; query: string } | null = null;

export function handFlavorQuery(productId: string, query: string) {
  flavorHint = { productId, query };
}

export function takeFlavorQuery(productId: string): string {
  const hint = flavorHint;
  flavorHint = null;
  return hint && hint.productId === productId ? hint.query : "";
}
