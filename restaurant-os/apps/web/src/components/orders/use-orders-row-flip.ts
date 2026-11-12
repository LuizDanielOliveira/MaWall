import { useLayoutEffect, useRef, type RefObject } from "react";
import type { Order } from "../../lib/api";
import {
  readDurationToken,
  availableFlipSlots,
  readEasingToken,
  type FlipTiming,
} from "../../ui/flip";
import { playOperationalChange } from "../../ui/operational-motion";
import { useFlip, type FlipArrivalPlayback } from "../../ui/use-flip";

/**
 * A LINHA VIAJA ATE O GRUPO NOVO -- so em evento real.
 *
 * A linha e montada dentro da secao do grupo (`key={group.key}`), e o React
 * escopa a `key` do pedido ao pai: quando o pedido troca de grupo, o cartao
 * antigo DESMONTA e um novo nasce na outra secao. Nenhum movimento preso ao
 * cartao sobrevive a isso -- por isso nada se mexia em Pedidos.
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
 * - `settled` falso enquanto QUALQUER consulta que alimenta os grupos (lista,
 *   PRONTO, disputas) ainda nao respondeu para a chave atual, mostra o dado
 *   da chave anterior (placeholder) ou esta relendo um cache anterior a
 *   montagem: a primeira resposta de cada fonte e carga, nao evento
 *   (`ordersListSettled`, logo abaixo).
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

/**
 * O recorte de uma consulta do react-query que a regra de prontidao le.
 *
 * `ordersRowSourceOf` le as seis propriedades SEM curto-circuito: o
 * react-query so re-renderiza pelas propriedades que o render leu, e uma
 * leitura condicional deixaria a tela presa num `settled` velho.
 */
export type OrdersRowSource = {
  isEnabled: boolean;
  data: unknown;
  isError: boolean;
  isFetching: boolean;
  isPlaceholderData: boolean;
  isFetchedAfterMount: boolean;
};

export function ordersRowSourceOf(query: OrdersRowSource): OrdersRowSource {
  return {
    isEnabled: query.isEnabled,
    data: query.data,
    isError: query.isError,
    isFetching: query.isFetching,
    isPlaceholderData: query.isPlaceholderData,
    isFetchedAfterMount: query.isFetchedAfterMount,
  };
}

/**
 * A fonte ja RESPONDEU para a chave atual?
 *
 * - desligada: nao ha o que esperar;
 * - placeholder: o que esta na tela e a resposta da chave ANTERIOR;
 * - sem dado e sem erro: pendente, nunca respondeu (a corrida da carga: a
 *   lista chega, o PRONTO chega 150 ms depois e as linhas dele pareceriam
 *   "chegaram agora");
 * - relendo um cache anterior a montagem (ou a troca de chave): o cache pode
 *   ter minutos, e a diferenca para a resposta fresca e atraso, nao evento.
 *
 * Erro conta como resposta: a tela assenta com o que tem. A primeira resposta
 * boa DEPOIS de um erro troca `ordersRowSourcesKey`, que e recorte, e tambem
 * nao anima.
 */
export function ordersRowSourceAnswered(source: OrdersRowSource): boolean {
  if (!source.isEnabled) return true;
  if (source.isPlaceholderData) return false;
  if (source.data === undefined && !source.isError) return false;
  if (source.isFetching && !source.isFetchedAfterMount) return false;
  return true;
}

export type OrdersListSources = {
  /** A pagina de 30. */
  list: OrdersRowSource;
  /** O recorte proprio de PRONTO: traz linha que a pagina nao tem. */
  ready: OrdersRowSource;
  /** Disputas abertas: a primeira resposta muda linha de grupo. */
  disputes: OrdersRowSource;
  /**
   * As consultas proprias de "Precisa de voce" (Onda 2): o rascunho mais
   * antigo e o cancelado do iFood com problema, que a pagina pode nao trazer.
   * Opcionais: sem elas, a regra de sempre.
   */
  decide?: OrdersRowSource;
  cancelled?: OrdersRowSource;
};

/**
 * A lista ASSENTOU: toda fonte que alimenta os grupos respondeu para a chave
 * atual. So entao o FLIP mede a base, e so entao uma mudanca de assinatura
 * pode ser evento (movimento da linha, releitura dos agregados).
 */
export function ordersListSettled(sources: OrdersListSources): boolean {
  if (sources.list.data === undefined) return false;
  return (
    ordersRowSourceAnswered(sources.list) &&
    ordersRowSourceAnswered(sources.ready) &&
    ordersRowSourceAnswered(sources.disputes) &&
    (!sources.decide || ordersRowSourceAnswered(sources.decide)) &&
    (!sources.cancelled || ordersRowSourceAnswered(sources.cancelled))
  );
}

/**
 * Quais fontes auxiliares tem dado: entra no `layoutKey`. Uma fonte que passa
 * de "sem dado" para "com dado" (primeira resposta, ou a volta depois de um
 * erro) muda o conjunto que a lista mostra sem evento de operacao nenhum.
 */
export function ordersRowSourcesKey(
  sources: Pick<OrdersListSources, "ready" | "disputes" | "decide" | "cancelled">,
): string {
  const has = (source: OrdersRowSource) => (source.data === undefined ? "0" : "1");
  let key = `ready:${has(sources.ready)},disputes:${has(sources.disputes)}`;
  if (sources.decide) key += `,decide:${has(sources.decide)}`;
  if (sources.cancelled) key += `,cancelled:${has(sources.cancelled)}`;
  return key;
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
export function playOrderRowArrivals(ids: readonly string[], root: HTMLElement, slots = ARRIVAL_CAP): FlipArrivalPlayback {
  const rows = ids.slice(0, Math.min(ARRIVAL_CAP, slots, availableFlipSlots(root))).map((id) => rowById(root, id));
  const stops = rows.map((row) => playOperationalChange(row));
  return {
    cancel: () => stops.forEach((stop) => stop()),
    isRunning: () => rows.some((row) => row?.hasAttribute("data-operational-change")),
  };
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
