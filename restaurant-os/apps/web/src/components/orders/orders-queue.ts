import type { OrderGroupKey } from "./orders-next-action";

/**
 * A FILA PAGINA E NAO ROLA: a conta, pura e avaliada em teste.
 *
 * A coluna da fila tem altura fixa (a janela menos o cabecalho). Ela mostra
 * so as linhas que CABEM inteiras, e o resto vai para a pagina seguinte,
 * alcancavel pelas setas. Nenhuma linha e cortada no pe da coluna e nenhuma
 * some: toda linha carregada cai em exatamente uma pagina.
 *
 * Aqui mora so a aritmetica. Quem mede (altura da coluna, de cada linha e do
 * rotulo do grupo) e o gancho `use-orders-queue-pages.ts`.
 */

/** Ordem fixa de leitura: o que decide primeiro, o historico por ultimo. */
export const GROUP_ORDER: OrderGroupKey[] = [
  "decidir",
  "prontos",
  "producao",
  "rota",
  "agendados",
  "concluidos",
];

export type QueueTab = "agora" | "agendados" | "concluidos";

/**
 * As abas so ESCOLHEM quais grupos aparecem. Nenhuma consulta muda: o
 * agrupamento continua sendo o de `orders-summary-scope.ts`.
 */
export const QUEUE_TABS: Record<QueueTab, readonly OrderGroupKey[]> = {
  agora: ["decidir", "prontos", "producao", "rota"],
  agendados: ["agendados"],
  concluidos: ["concluidos"],
};

export function tabOf(key: OrderGroupKey): QueueTab {
  if (key === "agendados") return "agendados";
  if (key === "concluidos") return "concluidos";
  return "agora";
}

type QueueGroup = {
  key: OrderGroupKey;
  orders: ReadonlyArray<{ id: string }>;
  total: number;
};

/** Os grupos de uma aba, na ordem fixa de leitura. */
export function groupsOfTab<G extends QueueGroup>(
  groups: readonly G[],
  tab: QueueTab,
): G[] {
  const keys = QUEUE_TABS[tab];
  return GROUP_ORDER.filter((key) => keys.includes(key))
    .map((key) => groups.find((group) => group.key === key))
    .filter((group): group is G => Boolean(group));
}

/**
 * Quantos pedidos a aba tem: a SOMA DOS TOTAIS dos grupos (o agregado do
 * servidor quando ele descreve o recorte), nunca o tamanho de uma pagina.
 */
export function tabCount(groups: readonly QueueGroup[], tab: QueueTab): number {
  const keys = QUEUE_TABS[tab];
  let sum = 0;
  for (const group of groups) {
    if (keys.includes(group.key)) sum += Math.max(0, group.total);
  }
  return sum;
}

export type PaginateQueueInput<O extends { id: string }> = {
  groups: ReadonlyArray<{ key: OrderGroupKey; orders: ReadonlyArray<O> }>;
  /** Altura da linha, ja com o respiro que a separa da proxima. */
  rowHeight: (order: O) => number;
  /** Altura do rotulo do grupo, ja com o respiro ate a primeira linha. */
  headHeight: number;
  /** Altura disponivel na coluna. Zero ou menos: sem medida, sem paginas. */
  available: number;
};

/**
 * Enche cada pagina com as linhas que cabem, na ordem dos grupos.
 *
 * - O rotulo do grupo se repete quando o grupo continua na pagina seguinte.
 * - Toda pagina tem ao menos uma linha, mesmo que a linha sozinha passe da
 *   altura (a coluna entao rola como rede de seguranca, nunca corta).
 * - Toda linha carregada cai em exatamente uma pagina.
 * - Sem medida (`available <= 0`: teste sem layout, aba escondida), uma
 *   pagina so, com tudo.
 */
export function paginateQueue<O extends { id: string }>(
  input: PaginateQueueInput<O>,
): string[][] {
  const { groups, rowHeight, headHeight, available } = input;
  const all: string[] = [];
  for (const group of groups) {
    for (const order of group.orders) all.push(order.id);
  }
  if (all.length === 0) return [[]];
  if (!(available > 0)) return [all];

  const pages: string[][] = [];
  let current: string[] = [];
  let used = 0;
  for (const group of groups) {
    let headOnPage = false;
    for (const order of group.orders) {
      const height = Math.max(0, rowHeight(order));
      const need = height + (headOnPage ? 0 : headHeight);
      if (current.length > 0 && used + need > available) {
        pages.push(current);
        current = [];
        used = 0;
        headOnPage = false;
      }
      used += height + (headOnPage ? 0 : headHeight);
      headOnPage = true;
      current.push(order.id);
    }
  }
  if (current.length > 0) pages.push(current);
  return pages;
}
