import { useLayoutEffect, useRef, type RefObject } from "react";
import type { Order } from "../../lib/api";
import {
  readDurationToken,
  readEasingToken,
  type FlipTiming,
} from "../../ui/flip";
import { playOperationalChange } from "../../ui/operational-motion";
import { useFlip } from "../../ui/use-flip";

/**
 * A LINHA VIAJA ATE O GRUPO NOVO — so em evento real.
 *
 * A linha e montada dentro da secao do grupo (`key={group.key}`), e o React
 * escopa a `key` do pedido ao pai: quando o pedido troca de grupo, o cartao
 * antigo DESMONTA e um novo nasce na outra secao. Nenhum movimento preso ao
 * cartao sobrevive a isso — por isso nada se mexia em Pedidos.
 *
 * O FLIP aqui e da LISTA, pelo id do pedido (`data-flip-id` na linha): o
 * retangulo antigo fica guardado na lista, e a linha nova sai de onde a velha
 * estava. Os vizinhos que abriram ou fecharam espaco deslizam no mesmo passo.
 *
 * Regra R1, na tabela pura de `ui/flip.ts`:
 * - `eventKey` muda so com evento de operacao (id, status, grupo das linhas
 *   que estao na tela);
 * - `layoutKey` e o recorte (chip, origem, filtros, busca, periodo, pagina,
 *   ordenacao, "Concluidos" aberto): mudar o recorte mede de novo e NUNCA
 *   anima;
 * - `settled` falso enquanto a lista mostra o dado da consulta anterior
 *   (placeholder): a resposta do recorte novo nao e evento.
 *
 * Pedido NOVO no mesmo recorte chega pela WAAPI de mudanca operacional na
 * propria LINHA, e o `data-operational-change` que ela publica acende a regra
 * `orders-row-arrive` de orders-v3.css. Movimento reduzido ou aba escondida:
 * nada anima, e o layout final e o mesmo.
 */

export const ORDER_ROW_FLIP_ATTRIBUTE = "data-flip-id";

const DRAWER_TOKEN = "--ros-duration-drawer";
const DRAWER_EASE_TOKEN = "--ros-ease-drawer";
const DRAWER_FALLBACK_MS = 520;
const DRAWER_FALLBACK_EASING = "cubic-bezier(0.22, 1.1, 0.36, 1)";
/** O mesmo teto do FLIP: uma leva grande chega sem coreografia. */
const ARRIVAL_CAP = 8;

export type OrdersRowFlipGroup = {
  key: string;
  /** As linhas REALMENTE montadas (grupo recolhido = nenhuma). */
  rows: readonly Pick<Order, "id" | "status">[];
};

/** id -> "grupo:status" das linhas na tela. */
export function ordersRowRevisions(
  groups: readonly OrdersRowFlipGroup[],
): Map<string, string> {
  const revisions = new Map<string, string>();
  for (const group of groups) {
    for (const order of group.rows) {
      revisions.set(order.id, `${group.key}:${order.status}`);
    }
  }
  return revisions;
}

/** Assinatura do que esta na tela: ids, status e grupo, na ordem da lista. */
export function ordersRowEventKey(groups: readonly OrdersRowFlipGroup[]): string {
  return groups
    .map(
      (group) =>
        `${group.key}=${group.rows.map((order) => `${order.id}:${order.status}`).join(",")}`,
    )
    .join("|");
}

/** Pedidos que continuam na tela mas mudaram de status ou de grupo. */
export function changedRowIds(
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
): string[] {
  const changed: string[] = [];
  for (const [id, revision] of after) {
    const previous = before.get(id);
    if (previous !== undefined && previous !== revision) changed.push(id);
  }
  return changed;
}

function rowById(root: HTMLElement, id: string): HTMLElement | null {
  for (const element of root.querySelectorAll<HTMLElement>(
    `[${ORDER_ROW_FLIP_ATTRIBUTE}]`,
  )) {
    if (element.getAttribute(ORDER_ROW_FLIP_ATTRIBUTE) === id) return element;
  }
  return null;
}

/** Chegada: a WAAPI curta na linha, no maximo 8 por evento. */
export function playOrderRowArrivals(ids: readonly string[], root: HTMLElement): void {
  for (const id of ids.slice(0, ARRIVAL_CAP)) {
    playOperationalChange(rowById(root, id));
  }
}

export function useOrdersRowFlip(
  rootRef: RefObject<HTMLElement | null>,
  options: {
    groups: readonly OrdersRowFlipGroup[];
    layoutKey: string;
    settled: boolean;
  },
): void {
  const { groups, layoutKey, settled } = options;
  const revisions = ordersRowRevisions(groups);
  const previousRevisions = useRef<Map<string, string> | null>(null);
  // Objetos ESTAVEIS: o FLIP os le no proprio commit, depois que o efeito
  // abaixo (declarado antes) os preencheu com o que este commit mudou.
  const priority = useRef<string[]>([]);
  const timing = useRef<FlipTiming>({
    duration: DRAWER_FALLBACK_MS,
    easing: DRAWER_FALLBACK_EASING,
    fallbackEasing: DRAWER_FALLBACK_EASING,
  });
  const tokensRoot = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (root && tokensRoot.current !== root) {
      tokensRoot.current = root;
      timing.current.duration = readDurationToken(
        root,
        DRAWER_TOKEN,
        DRAWER_FALLBACK_MS,
      );
      timing.current.easing = readEasingToken(
        root,
        DRAWER_EASE_TOKEN,
        DRAWER_FALLBACK_EASING,
      );
    }
    const before = previousRevisions.current;
    priority.current.length = 0;
    if (before) priority.current.push(...changedRowIds(before, revisions));
    if (settled) previousRevisions.current = revisions;
  });

  useFlip(rootRef, {
    attribute: ORDER_ROW_FLIP_ATTRIBUTE,
    eventKey: ordersRowEventKey(groups),
    layoutKey,
    timing: timing.current,
    settled,
    priorityIds: priority.current,
    onArrive: playOrderRowArrivals,
  });
}
