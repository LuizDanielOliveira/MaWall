/**
 * Impressao automatica das comandas de todas as origens — as DECISOES.
 *
 * Modulo puro de proposito: a central de pedidos so faz a entrada e saida
 * (localStorage e a fila de previas), e a regra de "o que imprimir agora"
 * mora aqui, onde da para provar sem navegador. Cada regra abaixo existe
 * porque a versao anterior perdia comanda de verdade:
 *
 *  1. O aparelho guarda DESDE QUANDO ele imprime (`watchingSince`), em vez de
 *     carimbar como impresso tudo o que ja estava na tela a cada montagem. O
 *     carimbo de montagem parecia inofensivo, mas `OrdersCenter` e desmontado
 *     a cada troca de aba do painel: bastava o operador ir ao mapa do salao
 *     por 30s para os pedidos que entraram no intervalo voltarem carimbados
 *     como "ja impressos" — sem nunca ter saido papel, e sem volta, porque o
 *     carimbo e persistido.
 *  2. A referencia de tempo do pedido e a COMANDA, nao so o `sentAt`. Um
 *     agendado e aceito de manha (`sentAt` = 10:05) e so ganha comanda as
 *     19:30, quando o tick dos agendados abre a producao: medindo pelo
 *     `sentAt`, o pedido mais facil de esquecer era o unico que nunca
 *     imprimia.
 *  3. Quem ja esta impresso (`done`) e quem esta em impressao AGORA
 *     (`claims`, com validade) sao coisas diferentes. O `claims` e o que
 *     impede duas abas do mesmo navegador de cuspir a mesma comanda duas
 *     vezes — e, por ter validade, tambem e o que faz a comanda perdida num
 *     F5 no meio da fila voltar a ser impressa em vez de sumir para sempre.
 */

/** Interruptor do aparelho (nunca do servidor: quem imprime e o navegador). */
export { AUTO_PRINT_ENABLED_KEY } from "./print-device-state.js";
/** Rastro temporal: comandas que JA sairam neste aparelho. */
export const AUTO_PRINT_DONE_KEY = "mawall.orders.channel-auto-print.done";
/** Reserva temporaria: comanda que ALGUMA aba esta imprimindo agora. */
export const AUTO_PRINT_CLAIM_KEY = "mawall.orders.channel-auto-print.claim";
/** Desde quando este aparelho e responsavel por imprimir. */
export const AUTO_PRINT_SINCE_KEY = "mawall.orders.channel-auto-print.since";

/** Uma pagina e pequena; o drain tem teto para nunca virar request storm. */
export const AUTO_PRINT_PAGE_SIZE = 100;
export const AUTO_PRINT_MAX_CURSOR_PAGES = 100;

/**
 * O rastro cobre todo o maior feed que uma rodada aceita (10 mil comandas).
 * Assim o limite de persistencia nunca e menor que o budget de leitura.
 */
export const AUTO_PRINT_DONE_LIMIT =
  AUTO_PRINT_PAGE_SIZE * AUTO_PRINT_MAX_CURSOR_PAGES;

/**
 * So imprime comanda que nasceu HA POUCO. E o cinto contra ressuscitar o
 * turno inteiro em papel quando alguem limpa o localStorage no meio do
 * almoco: o pior caso passa a ser os ultimos 15 minutos.
 */
export const AUTO_PRINT_MAX_AGE_MS = 15 * 60 * 1000;

/**
 * Validade da reserva. Curta o bastante para a comanda perdida (aba fechada,
 * F5, previa que ninguem fechou) voltar a fila ainda dentro da janela de 15
 * minutos; longa o bastante para o operador conseguir fechar a previa sem
 * outra aba imprimir por cima.
 */
export const AUTO_PRINT_CLAIM_TTL_MS = 2 * 60 * 1000;

/**
 * QUANDO a comanda deste pedido passou a existir — a referencia de tempo da
 * impressao automatica. `null` = este pedido nao imprime.
 *
 * Pedido em DRAFT espera decisao humana e pode ser recusado; cancelado nao
 * produz. Pedidos internos, inclusive do garcom, entram no mesmo terminal
 * central que recebe os pedidos dos canais. Sem comanda nao ha o que imprimir — e nao carimbar aqui e de
 * proposito: a comanda pode nascer no instante seguinte.
 */
export function channelPrintMoment(order) {
  if (!order || !order.origin) return null;
  if (order.status === "DRAFT" || order.status === "CANCELLED") return null;
  const tickets = order.kitchenTickets ?? [];
  if (tickets.length === 0) return null;

  let moment = null;
  const sentAt = Date.parse(order.sentAt ?? "");
  if (!Number.isNaN(sentAt)) moment = sentAt;
  for (const ticket of tickets) {
    const created = Date.parse(ticket?.createdAt ?? "");
    if (Number.isNaN(created)) continue;
    moment = moment === null ? created : Math.max(moment, created);
  }
  return moment;
}

/** Reservas vencidas somem: elas so existem para durar a impressao. */
export function pruneAutoPrintClaims(claims, now) {
  const alive = new Map();
  for (const [ticketId, expiresAt] of claims) {
    if (typeof expiresAt === "number" && expiresAt > now) {
      alive.set(ticketId, expiresAt);
    }
  }
  return alive;
}

/**
 * O feed so oferece comandas dos ultimos 15 minutos. Guardar o carimbo pelo
 * mesmo periodo DEPOIS da impressao cobre remontagens sem reter IDs para
 * sempre. O teto e o mesmo budget maximo que o drain aceita.
 */
export function pruneAutoPrintDone(done, now) {
  const minimumPrintedAt = now - AUTO_PRINT_MAX_AGE_MS;
  return new Map(
    [...done]
      .filter(
        ([ticketId, printedAt]) =>
          typeof ticketId === "string" &&
          typeof printedAt === "number" &&
          Number.isFinite(printedAt) &&
          printedAt >= minimumPrintedAt,
      )
      .sort((left, right) => left[1] - right[1])
      .slice(-AUTO_PRINT_DONE_LIMIT),
  );
}

/**
 * As comandas a imprimir agora, na ordem em que devem sair.
 *
 * Uma entrada por COMANDA (cozinha e bar sao papeis diferentes), so das
 * estacoes que este operador pode imprimir — enfileirar uma comanda sem
 * permissao travaria a fila no primeiro item invisivel, porque a fila so anda
 * quando a previa fecha.
 */
export function planChannelAutoPrint({
  candidates,
  now,
  watchingSince,
  done,
  claims,
  legacyDoneOrders = new Set(),
  legacyCutoff = null,
  canPrintKitchen,
  canPrintBar,
}) {
  const jobs = [];
  for (const candidate of candidates ?? []) {
    const order = candidate?.order;
    if (!order || !order.origin) continue;
    const ticket = (order.kitchenTickets ?? []).find(
      (item) => item?.id === candidate.ticketId,
    );
    // O AVISO da alteracao do pedido (RETIRAR / CANCELADO) nasce cancelado e
    // sai mesmo do pedido que caiu inteiro: e ele que manda a cozinha parar.
    const notice =
      ticket?.changeKind === "REMOVAL" || ticket?.changeKind === "CANCELLATION";
    if (order.status === "DRAFT") continue;
    if (order.status === "CANCELLED" && !notice) continue;
    if (!ticket || (ticket.status === "CANCELLED" && !notice)) continue;
    const moment = Date.parse(candidate.candidateAt ?? "");
    if (Number.isNaN(moment)) continue;
    // Comanda anterior a este aparelho assumir a impressao: abrir a central
    // no meio do turno nao pode cuspir o turno inteiro em papel.
    if (moment <= watchingSince) continue;
    if (now - moment > AUTO_PRINT_MAX_AGE_MS) continue;
    if (done.has(ticket.id)) continue;
    // Migracao do antigo rastro por pedido: ele protege somente comandas que
    // ja existiam quando o formato V2 foi criado. Ticket posterior passa.
    if (
      legacyDoneOrders.has(order.id) &&
      typeof legacyCutoff === "number" &&
      moment <= legacyCutoff
    ) {
      continue;
    }
    const claimedUntil = claims.get(ticket.id);
    if (typeof claimedUntil === "number" && claimedUntil > now) continue;

    const isBar = ticket?.kitchenStation?.type === "BAR";
    if (isBar ? !canPrintBar : !canPrintKitchen) continue;
    jobs.push({ orderId: order.id, ticketId: ticket.id, isBar });
  }
  return jobs;
}

/**
 * O carimbo PERMANENTE pode ser gravado agora?
 *
 * POR QUE ESTA DECISAO SAIU DA TELA. Ate 09/08/2026 ela morava dentro do
 * `onClosed` do `OrdersCenter`, e estava errada: gravava `done` em QUALQUER
 * fechamento da previa — Esc, X ou clique no fundo. Fechar sem imprimir
 * marcava o pedido como impresso para sempre NESTE aparelho, e o planejador
 * nunca mais o oferecia. Comanda de delivery perdida em silencio, com o
 * relogio de SLA do parceiro correndo.
 *
 * O cabecalho deste modulo ja descrevia exatamente esse modo de falha como o
 * que a separacao `done`/`claims` existe para impedir. Quem nao honrava a
 * distincao era o consumidor — entao a regra veio para ca, onde ha teste.
 *
 * DUAS CONDICOES, e as duas importam:
 *  - `impresso`: sem papel nao ha carimbo. Quando falso, NADA e gravado: nem
 *    `done` nem a baixa do `claim`. O claim vence em AUTO_PRINT_CLAIM_TTL_MS e
 *    o pedido volta a fila sozinho — o caminho de recuperacao ja desenhado.
 *  - `aindaNaFila`: o mesmo pedido pode ter mais de uma comanda (cozinha e
 *    bar). Carimbar na primeira esconderia a segunda, que ainda nao saiu.
 */
export function podeCarimbarImpressao({ impresso, aindaNaFila }) {
  return Boolean(impresso) && !aindaNaFila;
}
