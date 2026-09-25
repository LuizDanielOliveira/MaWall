/*
 * A FILA DO SALAO: QUEM PRECISA DE VOCE, E HA QUANTO TEMPO.
 *
 * Ate 17/09/2026 o diretorio de mesas era uma grade por area, em ordem de
 * cadastro. Para descobrir qual mesa precisava de atencao era preciso ler as
 * treze — e o cartao "Precisam de acao" somava tres status e ignorava item
 * pronto no passe, chamado antigo e sessao esquecida.
 *
 * Aqui mora a regra que ordena a tela, FORA do React: dado o estado de uma
 * mesa e o relogio, qual e o motivo dela estar na fila, em que faixa ela cai e
 * quanto tempo ela ja espera. Sem JSX, sem i18n, sem Date.now() implicito — o
 * relogio entra por parametro, entao o teste descreve o tempo em vez de
 * esperar por ele.
 */
import type { RestaurantTable } from "../../lib/api";
import { tableHasReadyToServe } from "../../lib/ready-to-serve.js";

/** Faixas da fila, na ordem em que aparecem na tela. */
export const TABLE_BANDS = ["now", "service", "free"] as const;
export type TableBand = (typeof TABLE_BANDS)[number];

/**
 * Motivo pelo qual a mesa esta na fila. A ordem desta lista E a prioridade:
 * `ready` (comida esfriando no passe) vence `payment` (cliente esperando a
 * conta), que vence `service` (cliente chamou), e assim por diante.
 */
export const TABLE_REASONS = [
  "ready",
  "payment",
  "service",
  "dirty",
  "forgotten",
  "blocked",
  "production",
  "seated",
  "idle",
  "free",
] as const;
export type TableReason = (typeof TABLE_REASONS)[number];

const REASON_RANK = new Map<TableReason, number>(
  TABLE_REASONS.map((reason, index) => [reason, index]),
);

/**
 * SESSAO ESQUECIDA: DOZE HORAS, NAO DUAS.
 *
 * O motor de alertas ja tem `TABLE_OCCUPIED_TOO_LONG` com padrao de 120 min, e
 * esse numero serve para o alerta ("esta mesa esta demorando"). Aqui o assunto
 * e outro: separar a mesa que esta demorando da mesa que NINGUEM FECHOU. Duas
 * horas acusaria um jantar longo; doze horas nao existe em restaurante nenhum.
 *
 * O caso real que motivou a regra: sessoes abertas ha ~1.491 h (62 dias) na
 * filial do dono, invisiveis na tela e responsaveis pelo saldo "EM ABERTO" que
 * a tela de Conta mostrava sem nenhuma conta na lista.
 */
export const FORGOTTEN_SESSION_MINUTES = 12 * 60;

/** Espera, em minutos, a partir da qual a linha ganha tratamento de atraso. */
export const LATE_WAIT_MINUTES = 15;

export type TableTicketCounts = {
  readonly ready: number;
  readonly preparing: number;
};

export type TableQueueEntry = {
  readonly table: RestaurantTable;
  readonly band: TableBand;
  readonly reason: TableReason;
  /** Minutos desde o marco que importa para ESTE motivo (ver `waitedMinutes`). */
  readonly waitedMinutes: number;
  readonly late: boolean;
  readonly forgotten: boolean;
  readonly tickets: TableTicketCounts;
  readonly orderCount: number;
  readonly partySize: number;
  readonly billCents: number;
  readonly hasSession: boolean;
};

const ACTIVE_ORDER_EXCLUDED = new Set(["DRAFT", "DELIVERED", "CANCELLED"]);
const PREPARING_TICKET = new Set(["OPEN", "IN_PREPARATION"]);

export function countTableTickets(table: RestaurantTable): TableTicketCounts {
  const tickets = (table.sessions?.[0]?.orders ?? []).flatMap(
    (order) => order.kitchenTickets ?? [],
  );
  let ready = 0;
  let preparing = 0;
  for (const ticket of tickets) {
    if (ticket.status === "READY") ready += 1;
    else if (PREPARING_TICKET.has(ticket.status)) preparing += 1;
  }
  return { ready, preparing };
}

function minutesSince(iso: string | null | undefined, nowMs: number) {
  if (!iso) return 0;
  const startedAt = Date.parse(iso);
  if (!Number.isFinite(startedAt)) return 0;
  return Math.max(0, Math.floor((nowMs - startedAt) / 60_000));
}

/**
 * O motivo e a faixa de uma mesa. `nowMs` entra por parametro de proposito: a
 * tela passa o relogio vivo e o teste passa um instante fixo.
 */
export function classifyTable(
  table: RestaurantTable,
  nowMs: number,
): TableQueueEntry {
  const session = table.sessions?.[0] ?? null;
  const tickets = countTableTickets(table);
  const orders = session?.orders ?? [];
  const orderCount = orders.filter((order) => order.status !== "DRAFT").length;
  const activeOrders = orders.filter(
    (order) => !ACTIVE_ORDER_EXCLUDED.has(order.status),
  ).length;
  const openMinutes = minutesSince(session?.openedAt, nowMs);
  const forgotten =
    Boolean(session) && openMinutes >= FORGOTTEN_SESSION_MINUTES;

  const base = {
    table,
    tickets,
    orderCount,
    partySize: session?.partySize ?? 0,
    billCents: session?.bill?.totalCents ?? 0,
    hasSession: Boolean(session),
    forgotten,
  } as const;

  const entry = (
    band: TableBand,
    reason: TableReason,
    waitedMinutes: number,
  ): TableQueueEntry => ({
    ...base,
    band,
    reason,
    waitedMinutes,
    /*
     * "Atrasada" mede a ESPERA do motivo, nunca a idade da sessao: uma mesa em
     * atendimento ha tres horas com tudo entregue nao esta atrasada, e uma
     * mesa que chamou o garcom ha 16 minutos esta.
     */
    late: band === "now" && waitedMinutes >= LATE_WAIT_MINUTES,
  });

  /*
   * A ORDEM DESTES TESTES E A REGRA. O primeiro que casar decide, entao um
   * item pronto no passe vence a conta pedida, que vence o chamado do garcom.
   * Trocar a ordem aqui muda a tela inteira — por isso o contrato a trava. Em
   * 24/09/2026 o dono levou esta mesma ordem para o mapa e a maquete.
   *
   * "Pronto" nao e mais so ticket `READY`: e a regra unica de
   * `lib/ready-to-serve`, a mesma do mapa e do garcom (item ou ticket `READY`
   * num pedido nao cancelado; sem detalhe, o status agregado do pedido).
   * `tickets.ready` continua sendo so a CONTAGEM que a linha escreve.
   */
  if (tableHasReadyToServe(table)) return entry("now", "ready", openMinutes);
  if (table.status === "WAITING_PAYMENT") {
    return entry("now", "payment", openMinutes);
  }
  if (table.status === "WAITING_SERVICE") {
    return entry("now", "service", openMinutes);
  }
  if (table.status === "DIRTY") return entry("now", "dirty", openMinutes);
  if (forgotten) return entry("now", "forgotten", openMinutes);
  if (table.status === "BLOCKED") return entry("now", "blocked", openMinutes);

  if (session) {
    if (activeOrders > 0 || tickets.preparing > 0) {
      return entry("service", "production", openMinutes);
    }
    if (orderCount === 0) return entry("service", "seated", openMinutes);
    return entry("service", "idle", openMinutes);
  }

  return entry("free", "free", 0);
}

/**
 * Ordena DENTRO de uma faixa: primeiro o motivo mais grave, depois quem espera
 * ha mais tempo, e o codigo da mesa como desempate estavel (sem ele, duas
 * mesas iguais trocariam de lugar a cada tique do relogio).
 */
export function compareQueueEntries(a: TableQueueEntry, b: TableQueueEntry) {
  const byReason =
    (REASON_RANK.get(a.reason) ?? 0) - (REASON_RANK.get(b.reason) ?? 0);
  if (byReason !== 0) return byReason;
  if (a.waitedMinutes !== b.waitedMinutes) {
    return b.waitedMinutes - a.waitedMinutes;
  }
  return a.table.code.localeCompare(b.table.code, undefined, {
    numeric: true,
  });
}

export function buildTableQueue(
  tables: readonly RestaurantTable[],
  nowMs: number,
): Record<TableBand, TableQueueEntry[]> {
  const queue: Record<TableBand, TableQueueEntry[]> = {
    now: [],
    service: [],
    free: [],
  };
  for (const table of tables) {
    const entry = classifyTable(table, nowMs);
    queue[entry.band].push(entry);
  }
  for (const band of TABLE_BANDS) queue[band].sort(compareQueueEntries);
  return queue;
}

/*
 * O TEMPO EM PARTES MUDOU DE ENDERECO, E ESTA LINHA EXISTE PARA QUE NINGUEM
 * PRECISE SABER DISSO.
 *
 * `describeWaited` nasceu aqui, para a fila do salao. A Conta passou a precisar
 * da mesma regra — ha quanto tempo esta conta espera — e copiar a funcao seria
 * aceitar que as duas telas divirjam no dia em que uma delas mudar de ideia
 * sobre o corte das 24 h. Ela mora em `lib/waited.ts` e continua saindo daqui.
 */
export { describeWaited } from "../../lib/waited.ts";
export type { WaitedParts } from "../../lib/waited.ts";
