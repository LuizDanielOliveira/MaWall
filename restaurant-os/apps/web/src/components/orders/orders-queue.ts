import {
  orderConsumerCancellationOf,
  type OrderGroupKey,
} from "./orders-next-action";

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
  /**
   * `status` so para a conta de Concluidos (`exactQueueCounts`);
   * `channelLink` so para o cancelamento do cliente (`attentionInHand`).
   */
  orders: ReadonlyArray<{
    id: string;
    status?: string;
    channelLink?: Parameters<typeof orderConsumerCancellationOf>[0]["channelLink"];
  }>;
};

/**
 * O QUE PEDE VOCE E NENHUMA FONTE DO PERIODO CONTA (Onda 2).
 *
 * O ponto da aba Agora somava a fila de aceite, as disputas e o atraso -- as
 * tres fontes que nao dependem da pagina. Ficavam de fora o cancelamento que o
 * iFood negou, nao respondeu ou nem soube (CANCELLED em "Precisa de voce",
 * pela tabela) e o cancelamento pedido pelo cliente (que a lista traz, lido
 * pela mesma funcao do agrupador). Aqui eles sao contados entre os pedidos EM
 * MAOS desse grupo. O ponto nao mostra numero (I6): a soma so decide se ele
 * acende.
 */
export function attentionInHand(groups: ReadonlyArray<QueueGroup>): number {
  const decidir = groups.find((group) => group.key === "decidir");
  let count = 0;
  for (const order of decidir?.orders ?? []) {
    if (order.status === "CANCELLED") count += 1;
    else if (orderConsumerCancellationOf(order).consumerCancellation?.pending) {
      count += 1;
    }
  }
  return count;
}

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
 * Os grupos que a fila desenha. Com BUSCA a aba nao recorta: quem procura um
 * pedido pelo codigo ou pelo nome quer ACHAR, e o pedido pode estar em
 * qualquer aba. Todos os grupos que casam aparecem, na ordem fixa.
 */
export function queueGroupsOf<G extends QueueGroup>(
  groups: readonly G[],
  tab: QueueTab,
  searching: boolean,
): G[] {
  if (!searching) return groupsOfTab(groups, tab);
  return GROUP_ORDER.map((key) => groups.find((group) => group.key === key)).filter(
    (group): group is G => Boolean(group),
  );
}

/** Os cinco status que ainda pedem alguma coisa (a ordem do enum no servidor). */
const ACTIVE_STATUSES = [
  "DRAFT",
  "SENT",
  "IN_PREPARATION",
  "PARTIALLY_READY",
  "READY",
] as const;
const DONE_STATUSES = ["DELIVERED", "CANCELLED"] as const;

export type QueueCounts = Record<QueueTab, number | null>;

/**
 * O NUMERO DA ABA E EXATO, OU NAO EXISTE.
 *
 * Nunca o tamanho de uma pagina parcial: com 30 pedidos por pagina, "Agora 3"
 * ao lado de 9 ativos espalhados por duas paginas e o numero que fecha a
 * Central com pedido esperando.
 *
 * - `wholeLoaded`: a resposta da lista trouxe o recorte INTEIRO. Ai qualquer
 *   aba se conta no cliente.
 * - `summary`: o agregado do servidor JA no recorte da lista (so quando ele o
 *   descreve: sem busca, sem mesa, sem atalho). Concluidos = entregues +
 *   cancelados. Os ativos o servidor so sabe somar: Agora e Agendados dividem
 *   os ativos pela leitura do cliente (horario, despacho), entao so tem numero
 *   quando TODOS os ativos do recorte estao em maos.
 * - `loaded`: os pedidos em maos (a pagina e a consulta propria de PRONTO).
 */
export function exactQueueCounts(input: {
  groups: ReadonlyArray<QueueGroup>;
  loaded: ReadonlyArray<{ id: string; status: string }>;
  summary?: { byStatus: Partial<Record<string, number>> } | null;
  wholeLoaded: boolean;
}): QueueCounts {
  const { groups, loaded, summary, wholeLoaded } = input;
  const rows = (tab: QueueTab) => {
    let sum = 0;
    for (const group of groups) {
      if (QUEUE_TABS[tab].includes(group.key)) sum += group.orders.length;
    }
    return sum;
  };
  const statusSum = (statuses: readonly string[]) =>
    summary
      ? statuses.reduce((sum, status) => sum + (summary.byStatus[status] ?? 0), 0)
      : null;
  const activeAggregate = statusSum(ACTIVE_STATUSES);
  const seen = new Set<string>();
  let activeLoaded = 0;
  for (const order of loaded) {
    if (seen.has(order.id)) continue;
    seen.add(order.id);
    if ((ACTIVE_STATUSES as readonly string[]).includes(order.status)) activeLoaded += 1;
  }
  const activesInHand =
    wholeLoaded || (activeAggregate !== null && activeLoaded >= activeAggregate);
  const done = statusSum(DONE_STATUSES);
  /*
   * O agregado conta por STATUS, e a fila por GRUPO: um CANCELLED que o iFood
   * negou mora em "Precisa de voce", um DELIVERED com disputa tambem. O que
   * esta em maos fora de Concluidos sai da conta do agregado -- senao a aba
   * Concluidos contaria o mesmo pedido que a aba Agora mostra.
   */
  let doneElsewhere = 0;
  const counted = new Set<string>();
  for (const group of groups) {
    if (group.key === "concluidos") continue;
    for (const order of group.orders) {
      if (counted.has(order.id)) continue;
      counted.add(order.id);
      if ((DONE_STATUSES as readonly string[]).includes(order.status ?? "")) {
        doneElsewhere += 1;
      }
    }
  }
  return {
    agora: activesInHand ? rows("agora") : null,
    agendados: activesInHand ? rows("agendados") : null,
    concluidos: wholeLoaded
      ? rows("concluidos")
      : done === null
        ? null
        : Math.max(0, done - doneElsewhere),
  };
}

/** O recorte da fila no servidor (`view` de `GET /orders` e do resumo). */
export type QueueView = "open" | "done";

/** A aba pede este recorte ao servidor (Agendados mora dentro de `open`). */
export function viewOfTab(tab: QueueTab): QueueView {
  return tab === "concluidos" ? "done" : "open";
}

/**
 * A API ANTIGA RECUSOU O RECORTE (Onda 2, PR B)?
 *
 * O servidor recusa parametro que nao conhece (`ValidationPipe` com
 * `forbidNonWhitelisted`): uma API sem `view` responde 400 com
 * "property view should not exist". So ESSE 400 e "API antiga". Um 400 de
 * outra causa -- o `view` sem `from` (`ORDER_VIEW_REQUIRES_FROM`), com cursor
 * (`ORDER_CURSOR_VIEW_UNSUPPORTED`) ou com valor invalido -- e erro de
 * verdade e segue o caminho de erro de sempre.
 */
export function isViewUnsupported(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { status, payload } = error as { status?: unknown; payload?: unknown };
  if (status !== 400 || !payload || typeof payload !== "object") return false;
  const message = (payload as { message?: unknown }).message;
  const lines: unknown[] = Array.isArray(message) ? message : [message];
  return lines.some(
    (line) =>
      typeof line === "string" &&
      line.trim() === "property view should not exist",
  );
}

/**
 * A resposta guarda o recorte que pediu (`null` = sem recorte). O
 * react-query mostra a resposta da chave anterior enquanto a nova chega: sem
 * esta marca, o total de Agora viraria o numero de Concluidos na troca de aba.
 */
export function withQueueView<T extends object>(
  result: T,
  view: QueueView | undefined,
): T & { queueView: QueueView | null } {
  return { ...result, queueView: view ?? null };
}

/**
 * O NUMERO DA ABA PELO RECORTE DO SERVIDOR (Onda 2, PR B).
 *
 * Com `view`, o servidor responde o recorte da aba, e o `total` da resposta e
 * a contagem exata dele (`open` = Agora + Agendados; `done` = Concluidos). O
 * numero de Concluidos deixa de depender dos pedidos em maos, e a lista de
 * Agora nao divide mais a pagina de 30 com os encerrados.
 *
 * - Concluidos: o total de `done`, quando conhecido.
 * - Agora e Agendados: o servidor nao separa os dois (a hora marcada e regra
 *   do painel, D1). Cada um so tem numero quando TODO o `open` do recorte esta
 *   em maos -- a lista de `open` inteira, ou os pedidos fora de Concluidos
 *   somando o total de `open` --, e ai se conta nos grupos.
 * - `screenOnly` (atalho de tela): o total do servidor nao descreve o que a
 *   tela mostra. So a lista inteira de `open` conta Agora e Agendados.
 */
export function viewQueueCounts(input: {
  groups: ReadonlyArray<QueueGroup>;
  openTotal: number | null;
  doneTotal: number | null;
  /** A lista de `open` veio inteira (pagina 1 com todo o recorte). */
  openWholeLoaded: boolean;
  screenOnly: boolean;
}): QueueCounts {
  const { groups, openTotal, doneTotal, openWholeLoaded, screenOnly } = input;
  const rows = (tab: QueueTab) => {
    let sum = 0;
    for (const group of groups) {
      if (QUEUE_TABS[tab].includes(group.key)) sum += group.orders.length;
    }
    return sum;
  };
  const openInHand = new Set<string>();
  for (const group of groups) {
    if (group.key === "concluidos") continue;
    for (const order of group.orders) openInHand.add(order.id);
  }
  const wholeOpen =
    openWholeLoaded ||
    (!screenOnly && openTotal !== null && openInHand.size >= openTotal);
  return {
    agora: wholeOpen ? rows("agora") : null,
    agendados: wholeOpen ? rows("agendados") : null,
    concluidos: screenOnly ? null : doneTotal,
  };
}

/** O numero da fila com busca: a soma das tres abas, se as tres sao exatas. */
export function searchQueueCount(counts: QueueCounts): number | null {
  const { agora, agendados, concluidos } = counts;
  if (agora === null || agendados === null || concluidos === null) return null;
  return agora + agendados + concluidos;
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

/** A disputa aberta como a faixa a le: so o pedido e o prazo. */
type OpenDisputeRef = {
  orderId?: string | null;
  expiresAt?: string | null;
};

/**
 * A DISPUTA ESTA A VISTA NA COLUNA? (Onda 3, A6)
 *
 * A faixa vermelha "N disputa(s)" ocupava o lugar de uma linha mesmo com a
 * linha da disputa logo abaixo, dizendo "Negociacao · 12:30". Ela so aparece
 * quando ha disputa que a coluna NAO mostra. Duas perguntas, separadas porque
 * so a segunda depende da altura da coluna (veja `disputeOutOfSight`):
 *
 * - `inRows`: toda disputa tem pedido, e ele esta numa linha montada da fila.
 *   Fora disso esta em outra marca, outro filtro, outra aba, sob a busca, em
 *   outra pagina do servidor, no grupo recolhido -- ou a disputa nem tem
 *   pedido ligado.
 * - `onPage`: e essa linha esta na pagina aberta da coluna (`visibleIds`;
 *   sem ele a coluna mostra tudo).
 */
export function disputeSightOf(input: {
  disputes: ReadonlyArray<OpenDisputeRef>;
  groups: ReadonlyArray<{
    key: OrderGroupKey;
    rows: ReadonlyArray<{ id: string }>;
  }>;
  /** O mesmo `doneExpanded` da lista: recolhido nao monta linha. */
  doneExpanded: boolean;
  visibleIds?: ReadonlySet<string>;
}): { inRows: boolean; onPage: boolean } {
  const rows = new Set<string>();
  for (const group of input.groups) {
    if (group.key === "concluidos" && !input.doneExpanded) continue;
    for (const row of group.rows) rows.add(row.id);
  }
  const inRows = input.disputes.every(
    (dispute) => Boolean(dispute.orderId) && rows.has(dispute.orderId as string),
  );
  const onPage =
    !input.visibleIds ||
    input.disputes.every(
      (dispute) =>
        Boolean(dispute.orderId) && input.visibleIds!.has(dispute.orderId as string),
    );
  return { inRows, onPage };
}

/**
 * A FAIXA APARECE? So com disputa fora de vista.
 *
 * `pageHeld`: a linha ja esteve na pagina aberta, com o mesmo recorte e a
 * mesma pagina. A faixa ocupa altura da coluna: quando ela sai, a coluna
 * cresce e a paginacao pode puxar a linha da disputa para a pagina anterior.
 * Sem esta trava a faixa voltaria, a coluna encolheria, a linha voltaria, e
 * a faixa piscaria sem fim. Fora de linha (outra aba, filtro, marca, busca)
 * a trava nao vale: ali a faixa nunca mexe na linha.
 */
export function disputeOutOfSight(
  sight: { inRows: boolean; onPage: boolean },
  pageHeld: boolean,
): boolean {
  return !sight.inRows || (!sight.onPage && !pageHeld);
}

/**
 * O pedido que o clique na faixa abre: o da disputa de PRAZO MAIS CURTO --
 * o prazo que a faixa exibe --, nunca a primeira que a API devolveu. Sem
 * prazo publicado em nenhuma, a primeira com pedido.
 */
export function disputeToOpen(
  disputes: ReadonlyArray<OpenDisputeRef>,
): string | null {
  const nearest =
    disputes
      .map((dispute) => dispute.expiresAt)
      .filter((value): value is string => Boolean(value))
      .sort()[0] ?? null;
  const target =
    disputes.find(
      (dispute) => dispute.orderId && dispute.expiresAt === nearest,
    ) ??
    disputes.find((dispute) => dispute.orderId) ??
    null;
  return target?.orderId ?? null;
}
