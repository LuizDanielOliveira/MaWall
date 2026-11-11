import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Order } from "../../lib/api";
import type { OrderGroupKey } from "./orders-next-action";
import { paginateQueue } from "./orders-queue";

/**
 * A FILA PAGINA E NAO ROLA: quem mede.
 *
 * A coluna da fila tem a altura da janela. Este gancho le essa altura (um
 * ResizeObserver no corpo da fila), a altura real de cada linha ja desenhada
 * e a do rotulo do grupo, e entrega as linhas da pagina visivel. A conta mora
 * em `orders-queue.ts`, pura e avaliada em teste.
 *
 * - Sem medida (teste sem layout, aba escondida pelo Activity, que mede zero),
 *   uma pagina so, com tudo: o gancho nunca esconde linha por falta de medida.
 * - Linha ainda nao desenhada entra com uma estimativa; depois de desenhada,
 *   com a altura real. Se a pagina ainda assim passar da coluna, a correcao
 *   roda antes da pintura e manda a ultima linha para a pagina seguinte.
 * - As setas encadeiam com as paginas do servidor (30 por vez): depois da
 *   ultima pagina visivel vem a primeira da proxima pagina do servidor.
 */

/** Linha de duas faixas; a terceira (selos) so quando ha selo. */
const ESTIMATED_ROW = 64;
const ESTIMATED_ROW_WITH_CHIPS = 92;
const ESTIMATED_HEAD = 34;
/** A faixa do paginador, quando ainda nao foi medida. */
const ESTIMATED_PAGER = 52;

type QueueGroup = { key: OrderGroupKey; orders: Order[] };

function estimateRow(order: Order) {
  return order.fulfillmentNote || order.status === "CANCELLED"
    ? ESTIMATED_ROW_WITH_CHIPS
    : ESTIMATED_ROW;
}

function px(value: string) {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

type PageState = {
  /** O recorte em que a pagina foi escolhida. Outro recorte volta ao inicio. */
  key: string;
  page: number;
  /** Veio pela seta "anterior" da pagina do servidor: entra na ultima. */
  endOfServerPage: number | null;
};

export function useOrdersQueuePages({
  groups,
  layoutKey,
  serverPage,
  totalPages,
  setServerPage,
}: {
  groups: readonly QueueGroup[];
  layoutKey: string;
  serverPage: number;
  totalPages: number;
  setServerPage: (page: number) => void;
}) {
  /*
   * O corpo da fila e um REF, nao estado: guardar o elemento em estado faria
   * cada montagem (e cada volta da aba retida pelo Activity) pagar um commit
   * aninhado so para descobrir o mesmo elemento.
   */
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const observed = useRef<{ element: HTMLElement; observer: ResizeObserver } | null>(null);
  const [height, setHeight] = useState(0);
  const [metrics, setMetrics] = useState<{
    rows: ReadonlyMap<string, number>;
    head: number;
    gap: number;
    pager: number;
    padding: number;
  }>(() => ({
    rows: new Map(),
    head: ESTIMATED_HEAD,
    gap: 0,
    pager: ESTIMATED_PAGER,
    padding: 0,
  }));
  const [nudge, setNudge] = useState({ key: "", by: 0 });
  const [pageState, setPageState] = useState<PageState>({
    key: layoutKey,
    page: 0,
    endOfServerPage: null,
  });

  /*
   * Liga o observador ao corpo que esta na tela. A primeira leitura vem do
   * proprio observador (assincrona), nunca de um setState no commit.
   */
  useLayoutEffect(() => {
    const element = bodyRef.current;
    if (observed.current?.element === element) return;
    observed.current?.observer.disconnect();
    observed.current = null;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const next = element.clientHeight;
      // Aba escondida (Activity) mede zero: guarda a ultima medida boa.
      if (next <= 0) return;
      setHeight((current) => (current === next ? current : next));
    });
    observer.observe(element);
    observed.current = { element, observer };
  });
  useEffect(
    () => () => {
      observed.current?.observer.disconnect();
      observed.current = null;
    },
    [],
  );

  const nudgeKey = `${layoutKey}|${height}`;
  const nudgeBy = nudge.key === nudgeKey ? nudge.by : 0;

  const pages = useMemo(() => {
    if (height <= 0) return paginateQueue({ groups, rowHeight: () => 0, headHeight: 0, available: 0 });
    const rowHeight = (order: Order) =>
      (metrics.rows.get(order.id) ?? estimateRow(order)) + metrics.gap;
    const plan = (available: number) =>
      paginateQueue({
        groups,
        rowHeight,
        headHeight: metrics.head,
        available: available - metrics.padding - nudgeBy,
      });
    const whole = plan(height);
    if (whole.length <= 1 && totalPages <= 1) return whole;
    return plan(height - metrics.pager);
  }, [groups, height, metrics, nudgeBy, totalPages]);

  const lastPage = Math.max(0, pages.length - 1);
  const wanted =
    pageState.key === layoutKey
      ? pageState.page
      : pageState.endOfServerPage === serverPage
        ? lastPage
        : 0;
  const page = Math.min(Math.max(0, wanted), lastPage);
  const showPager = pages.length > 1 || totalPages > 1;
  const measured = height > 0;
  const visibleIds = useMemo(
    () => (measured && showPager ? new Set(pages[page] ?? []) : undefined),
    [measured, showPager, pages, page],
  );

  /*
   * MEDIDA REAL, ANTES DA PINTURA. Le a altura de cada linha desenhada, do
   * rotulo e do paginador; se a pagina ainda passa da coluna, encolhe a
   * altura util pelo excesso (a ultima linha desce para a pagina seguinte).
   */
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body || height <= 0) return;
    const list = body.querySelector<HTMLElement>(".orders-list");
    let changed = false;
    const rows = new Map(metrics.rows);
    for (const row of body.querySelectorAll<HTMLElement>(".order-row[data-flip-id]")) {
      const id = row.getAttribute("data-flip-id");
      const value = row.offsetHeight;
      if (!id || value <= 0) continue;
      if (Math.abs((rows.get(id) ?? -1) - value) > 0.5) {
        rows.set(id, value);
        changed = true;
      }
    }
    const headNode = body.querySelector<HTMLElement>(".orders-group-head");
    const head = headNode ? headNode.offsetHeight : metrics.head;
    const rowsNode = body.querySelector<HTMLElement>(".orders-group-rows");
    const gap = rowsNode ? px(getComputedStyle(rowsNode).rowGap) : metrics.gap;
    const pagerNode = body.querySelector<HTMLElement>(".orders-pagination");
    const pager = pagerNode ? pagerNode.offsetHeight : metrics.pager;
    const padding = list
      ? px(getComputedStyle(list).paddingTop) + px(getComputedStyle(list).paddingBottom)
      : metrics.padding;
    if (
      changed ||
      head !== metrics.head ||
      gap !== metrics.gap ||
      pager !== metrics.pager ||
      padding !== metrics.padding
    ) {
      setMetrics({ rows, head, gap, pager, padding });
      return;
    }
    // Uma linha sozinha mais alta que a coluna rola (rede); nao ha o que mover.
    if (!list || list.querySelectorAll(".order-row").length <= 1) return;
    const overflow = list.scrollHeight - list.clientHeight;
    if (overflow > 1) {
      setNudge({ key: nudgeKey, by: nudgeBy + overflow });
    }
    // Mede de novo quando a pagina, os grupos ou a propria medida mudam: e
    // quando as linhas desenhadas mudam. O relogio de 1 s nao entra.
  }, [groups, visibleIds, height, metrics, nudgeKey, nudgeBy]);

  const go = (next: number) =>
    setPageState({ key: layoutKey, page: next, endOfServerPage: null });

  return {
    bodyRef,
    visibleIds,
    page,
    pages: pages.length,
    showPager,
    canPrev: page > 0 || serverPage > 1,
    canNext: page < lastPage || serverPage < totalPages,
    prev: () => {
      if (page > 0) return go(page - 1);
      if (serverPage > 1) {
        setPageState({ key: layoutKey, page: 0, endOfServerPage: serverPage - 1 });
        setServerPage(serverPage - 1);
      }
    },
    next: () => {
      if (page < lastPage) return go(page + 1);
      if (serverPage < totalPages) {
        setPageState({ key: layoutKey, page: 0, endOfServerPage: null });
        setServerPage(serverPage + 1);
      }
    },
  };
}
