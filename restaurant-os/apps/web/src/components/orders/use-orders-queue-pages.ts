import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { Order } from "../../lib/api";
import { channelConclusionOf } from "./channel-conclusion";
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
 *   roda antes da pintura e manda a ultima linha para a pagina seguinte. A
 *   correcao vale para AQUELAS medidas: quando as linhas medem diferente, ela
 *   volta a zero (senao so cresceria, e a coluna perderia linha que cabe).
 * - As setas encadeiam com as paginas do servidor (30 por vez): depois da
 *   ultima pagina visivel vem a primeira da proxima pagina do servidor, e a
 *   seta "anterior" na primeira pagina entra na ULTIMA da pagina anterior.
 * - Outro recorte (aba, filtro, busca, atalho) ou outra pagina do servidor
 *   pedida por fora volta SEMPRE a primeira pagina da coluna.
 * - O foco nao se perde: a seta que fica desabilitada passa o foco para a
 *   outra, e a linha focada que muda de pagina leva a coluna junto.
 */

/** Linha de duas faixas; a terceira (selos) so quando ha selo. */
const ESTIMATED_ROW = 64;
const ESTIMATED_ROW_WITH_CHIPS = 88;
const ESTIMATED_HEAD = 34;
/** A faixa do paginador, quando ainda nao foi medida. */
const ESTIMATED_PAGER = 50;
/**
 * A faixa de disputas (botao de 44 px) mais o vao da coluna (8 px), quando
 * ainda nao foi medida. A primeira vez que ela aparece, a medida real vale.
 */
const ESTIMATED_RAIL = 52;
/** "A ultima pagina", seja qual for a conta quando a lista chegar. */
const LAST_PAGE = Number.MAX_SAFE_INTEGER;

/**
 * A linha da fila: um pedido, ou o pedido do link que ainda espera aceite
 * (Onda 2), que entra so com o id da linha (`ticket:<id>`).
 */
type QueueEntry = Order | { id: string };
type QueueGroup = { key: OrderGroupKey; orders: ReadonlyArray<QueueEntry> };

/*
 * O cancelado deixou de abrir a terceira faixa (Onda 2: o estado do
 * cancelamento e dito pela tabela, a direita). O selo mais comum que sobrou e
 * o "Concluido" do parceiro; a medida real corrige o resto.
 */
function estimateRow(entry: QueueEntry) {
  // O ticket tem as duas faixas da linha e nenhum selo.
  if (!("status" in entry)) return ESTIMATED_ROW;
  return channelConclusionOf(entry) !== null
    ? ESTIMATED_ROW_WITH_CHIPS
    : ESTIMATED_ROW;
}

function px(value: string) {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

type PageState = {
  /** O recorte em que a pagina foi escolhida (sem a pagina do servidor). */
  scope: string;
  /** A pagina do servidor em que a pagina da coluna foi escolhida. */
  serverPage: number;
  /** Pagina da coluna; `LAST_PAGE` = a ultima, quando a lista chegar. */
  page: number;
};

type Metrics = {
  rows: ReadonlyMap<string, number>;
  head: number;
  gap: number;
  pager: number;
  padding: number;
  /** Sobe a cada medida nova: a correcao por excesso vale so para ela. */
  revision: number;
};

type FocusMemory = { kind: "row"; id: string } | { kind: "pager" } | null;

function rowElement(body: HTMLElement, id: string) {
  for (const row of body.querySelectorAll<HTMLElement>(".order-row[data-flip-id]")) {
    if (row.getAttribute("data-flip-id") === id) return row;
  }
  return null;
}

export function useOrdersQueuePages({
  groups,
  scopeKey,
  serverPage,
  totalPages,
  setServerPage,
  rail,
}: {
  groups: readonly QueueGroup[];
  /** O recorte em vigor (aba, filtros, busca, atalho), SEM a pagina do servidor. */
  scopeKey: string;
  serverPage: number;
  totalPages: number;
  setServerPage: (page: number) => void;
  /**
   * A FAIXA DE DISPUTAS, IRMA DO CORPO NA COLUNA (Onda 3, A6). Ela so aparece
   * com disputa fora de vista, e mostrar ou esconder nao pode mudar as
   * paginas: a faixa que sai devolveria altura, a linha da disputa subiria de
   * pagina, sairia de vista, e a faixa voltaria, sem fim. Por isso, com
   * `reserve` (ha disputa aberta), a altura dela sai da conta SEMPRE, como a
   * do paginador -- mostrada ou nao. Escondida, sobra o vao no fim da coluna.
   */
  rail?: { ref: RefObject<HTMLElement | null>; reserve: boolean };
}) {
  /*
   * O corpo da fila e um REF, nao estado: guardar o elemento em estado faria
   * cada montagem (e cada volta da aba retida pelo Activity) pagar um commit
   * aninhado so para descobrir o mesmo elemento.
   */
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const observed = useRef<{
    element: HTMLElement;
    release: () => void;
  } | null>(null);
  const focusMemory = useRef<FocusMemory>(null);
  /**
   * A altura da coluna SEM a faixa de disputas: o corpo medido mais a faixa,
   * quando ela esta na tela na hora da medida. Assim a mesma coluna da a
   * mesma altura com a faixa ou sem ela.
   */
  const [height, setHeight] = useState(0);
  const [railHeight, setRailHeight] = useState(ESTIMATED_RAIL);
  const railRef = rail?.ref;
  const [metrics, setMetrics] = useState<Metrics>(() => ({
    rows: new Map(),
    head: ESTIMATED_HEAD,
    gap: 0,
    pager: ESTIMATED_PAGER,
    padding: 0,
    revision: 0,
  }));
  const [nudge, setNudge] = useState({ key: "", by: 0 });
  const [pageState, setPageState] = useState<PageState>({
    scope: scopeKey,
    serverPage,
    page: 0,
  });

  /*
   * OUTRO RECORTE, PRIMEIRA PAGINA. A troca e gravada no proprio render (o
   * padrao de estado derivado do React): sem gravar, voltar ao recorte antigo
   * ressuscitaria a pagina que ele tinha.
   */
  let current = pageState;
  if (pageState.scope !== scopeKey || pageState.serverPage !== serverPage) {
    current = { scope: scopeKey, serverPage, page: 0 };
    setPageState(current);
  }

  /*
   * Liga o observador ao corpo que esta na tela. A primeira leitura vem do
   * proprio observador (assincrona), nunca de um setState no commit. O mesmo
   * corpo escuta o foco: e assim que a coluna sabe onde o teclado estava.
   */
  useLayoutEffect(() => {
    const element = bodyRef.current;
    if (observed.current?.element === element) return;
    observed.current?.release();
    observed.current = null;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const next = element.clientHeight;
      // Aba escondida (Activity) mede zero: guarda a ultima medida boa.
      if (next <= 0) return;
      // A faixa na tela agora: a altura dela mais o vao ate o corpo.
      const node = railRef?.current;
      const railSpace =
        node && node.isConnected
          ? node.offsetHeight +
            (node.parentElement ? px(getComputedStyle(node.parentElement).rowGap) : 0)
          : 0;
      if (railSpace > 0) {
        setRailHeight((value) => (value === railSpace ? value : railSpace));
      }
      const full = next + railSpace;
      setHeight((value) => (value === full ? value : full));
    });
    observer.observe(element);
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target as HTMLElement | null;
      const id = target
        ?.closest?.(".order-row[data-flip-id]")
        ?.getAttribute("data-flip-id");
      if (id) focusMemory.current = { kind: "row", id };
      else if (target?.closest?.(".orders-pagination")) focusMemory.current = { kind: "pager" };
      else focusMemory.current = null;
    };
    const onFocusOut = (event: FocusEvent) => {
      // So o foco que FOI para outro lugar apaga a memoria. Sem destino (o
      // elemento saiu da arvore, a seta ficou desabilitada) ela fica.
      const next = event.relatedTarget as HTMLElement | null;
      if (next && !element.contains(next)) focusMemory.current = null;
    };
    element.addEventListener("focusin", onFocusIn);
    element.addEventListener("focusout", onFocusOut);
    observed.current = {
      element,
      release: () => {
        observer.disconnect();
        element.removeEventListener("focusin", onFocusIn);
        element.removeEventListener("focusout", onFocusOut);
      },
    };
  });
  useEffect(
    () => () => {
      observed.current?.release();
      observed.current = null;
    },
    [],
  );

  const reserve = rail?.reserve ? railHeight : 0;
  const nudgeKey = `${scopeKey}|${serverPage}|${height}|${reserve}|${metrics.revision}`;
  const nudgeBy = nudge.key === nudgeKey ? nudge.by : 0;

  const pages = useMemo(() => {
    if (height <= 0) return paginateQueue({ groups, rowHeight: () => 0, headHeight: 0, available: 0 });
    const rowHeight = (order: QueueEntry) =>
      (metrics.rows.get(order.id) ?? estimateRow(order)) + metrics.gap;
    const plan = (available: number) =>
      paginateQueue({
        groups,
        rowHeight,
        headHeight: metrics.head,
        available: available - metrics.padding - nudgeBy - reserve,
      });
    const whole = plan(height);
    if (whole.length <= 1 && totalPages <= 1) return whole;
    return plan(height - metrics.pager);
  }, [groups, height, metrics, nudgeBy, reserve, totalPages]);

  const lastPage = Math.max(0, pages.length - 1);
  const page = Math.min(Math.max(0, current.page), lastPage);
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
      setMetrics({ rows, head, gap, pager, padding, revision: metrics.revision + 1 });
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

  /*
   * O FOCO NAO SE PERDE. Depois de cada pintura: a linha focada que foi para
   * outra pagina leva a coluna ate ela (e volta a ter o foco, se ele caiu no
   * corpo da pagina); a seta que ficou desabilitada entrega o foco a outra.
   */
  useLayoutEffect(() => {
    const body = bodyRef.current;
    const memory = focusMemory.current;
    if (!body || !memory) return;
    const active = document.activeElement;
    const lost =
      !active ||
      active === document.body ||
      (body.contains(active) && active.matches("button:disabled"));
    if (memory.kind === "row") {
      const row = rowElement(body, memory.id);
      if (!row) {
        const target = pages.findIndex((ids) => ids.includes(memory.id));
        if (target >= 0 && target !== page) {
          setPageState({ scope: scopeKey, serverPage, page: target });
        }
        return;
      }
      if (lost) row.focus({ preventScroll: true });
      return;
    }
    if (!lost) return;
    const arrow = [
      ...body.querySelectorAll<HTMLButtonElement>(".orders-pagination button"),
    ].find((button) => !button.disabled);
    arrow?.focus({ preventScroll: true });
  });

  /*
   * A seta guarda o foco nela: o clique do Safari nao foca o botao, e a
   * memoria de uma linha focada antes nao pode puxar a coluna de volta.
   */
  const choose = (next: PageState) => {
    focusMemory.current = { kind: "pager" };
    setPageState(next);
  };

  return {
    bodyRef,
    visibleIds,
    page,
    pages: pages.length,
    showPager,
    canPrev: page > 0 || serverPage > 1,
    canNext: page < lastPage || serverPage < totalPages,
    prev: () => {
      if (page > 0) return choose({ scope: scopeKey, serverPage, page: page - 1 });
      if (serverPage > 1) {
        choose({ scope: scopeKey, serverPage: serverPage - 1, page: LAST_PAGE });
        setServerPage(serverPage - 1);
      }
    },
    next: () => {
      if (page < lastPage) return choose({ scope: scopeKey, serverPage, page: page + 1 });
      if (serverPage < totalPages) {
        choose({ scope: scopeKey, serverPage: serverPage + 1, page: 0 });
        setServerPage(serverPage + 1);
      }
    },
    /**
     * LEVA A COLUNA ATE A LINHA (Onda 3: o clique na faixa de disputas). Se a
     * linha esta nas paginas desta coluna, abre a pagina dela e devolve
     * `true`; fora delas (outra aba, filtro, marca, busca, outra pagina do
     * servidor), nao mexe em nada e devolve `false`. A memoria do foco passa
     * a ser a linha: a correcao de foco nao puxa a coluna de volta para uma
     * linha focada antes.
     */
    revealRow: (id: string) => {
      const target = pages.findIndex((ids) => ids.includes(id));
      if (target < 0) return false;
      focusMemory.current = { kind: "row", id };
      if (target !== page) setPageState({ scope: scopeKey, serverPage, page: target });
      return true;
    },
  };
}
