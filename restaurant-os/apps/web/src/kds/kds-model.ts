import type { KitchenTicket, RankedKitchenItem } from "../lib/api";
import { channelReadySignalApplies } from "./kds-pass-release";
import {
  getTicketPrepMinutes,
  getTicketStartedAt,
  getTableLabel,
  shortProductionId,
} from "../components/production/production.utils";

/**
 * Modelo de leitura do KDS. Deriva, a partir dos tickets crus da API, tudo o
 * que a tela precisa: estados, prazos, praças do pedido, alertas (alergia,
 * alteração pós-envio, prioridade) e a pressão operacional explicável.
 *
 * Funções puras: nenhum acesso a rede/DOM. O clock entra por parâmetro.
 */

export type KdsMode = "integrated" | "kiosk";
/** As telas Cozinha e Bar são gêmeas: mesmo motor, fila diferente. */
export type KdsKind = "kitchen" | "bar";
/**
 * "focus" e o modo padrao desde 07/09/2026 (Foco): uma fila so, por prazo, em
 * tres alturas (Agora / A seguir / Fila) e o trilho "No passe" para o que ja
 * saiu da cozinha. Os quatro quadros antigos continuam como modos.
 */
export type KdsView = "focus" | "flow" | "stations" | "grid" | "pass";
export type KdsStatusFilter =
  "ALL" | "OPEN" | "IN_PREPARATION" | "READY" | "LATE";
export type KdsOrigin = "hall" | "counter" | "delivery" | "takeaway";
/**
 * QUEM VENDEU o pedido — e nao por onde a comida sai.
 *
 * `KdsOrigin` acima deriva do CANAL (`DELIVERY`, `TAKEAWAY`, `COUNTER`), e por
 * isso um delivery do balcao, um do link publico e um do iFood chegavam na
 * cozinha com o rotulo identico "Delivery". As consequencias sao diferentes e
 * a cozinha precisa das tres: o do iFood tem prazo do parceiro correndo e um
 * sinal de PRONTO para disparar (`needsChannelReadySignal`); o do link tem
 * cliente sem app, esperando o WhatsApp do operador; o do balcao tem alguem
 * ali para perguntar.
 *
 * O dado ja vinha na resposta (`ticket.order.origin` — `ticketInclude()` do
 * `kitchen.service.ts` faz `order: { include: ... }` sem `select`, entao todo
 * escalar de `Order` atravessa) e morria no view-model.
 */
export type KdsSource = "internal" | "publicLink" | "ifood" | "ninetyNineFood";
export type KdsFlagFilter = "priority" | "allergy" | "late" | "changed";
export type KdsPressureLevel = "low" | "medium" | "high" | "critical";
export type KdsTimerTone = "normal" | "attention" | "late" | "done";

export type KdsExtraFilters = {
  origins: KdsOrigin[];
  flags: KdsFlagFilter[];
};

export const EMPTY_EXTRA_FILTERS: KdsExtraFilters = { origins: [], flags: [] };

export type KdsStationProgress = {
  stationId: string;
  stationName: string;
  /** READY ou DELIVERED = praça concluída para fins de passe. */
  done: boolean;
  active: boolean;
};

export type KdsTicketVM = {
  ticket: KitchenTicket;
  id: string;
  orderId: string;
  /** "#128" — código curto do pedido para leitura à distância. */
  code: string;
  /** A loja do pedido quando a filial vende por marcas. */
  brandName: string | null;
  tableLabel: string;
  origin: KdsOrigin;
  /** Quem vendeu (`ticketSource`), independente do canal de saida. */
  source: KdsSource;
  waiterName: string | null;
  stationId: string;
  stationName: string | null;
  status: KitchenTicket["status"];
  priority: boolean;
  allergy: string | null;
  changedAfterSend: boolean;
  /** Prazo absoluto (epoch ms) e minutos de preparo do cardápio. */
  prepMinutes: number;
  startedAtMs: number;
  /**
   * O prazo que o anel le. Comanda no relogio (pronto pelo tempo, 15/11/2026):
   * o `readyDeadlineAt` gravado quando ela nasceu. Fora do relogio (mesa,
   * salao, balcao desligado, comanda antiga): o tempo do produto, como antes.
   */
  deadlineMs: number;
  /**
   * Quando a comanda "deve estar pronta" (`readyDueAt`), ou null fora do
   * relogio. E daqui que o anel passa de normal a atencao, e e daqui que a
   * faixa "Ja deu o tempo" aparece no modo sem tela na cozinha.
   */
  readyDueMs: number | null;
  /** Praças do MESMO pedido presentes na fila (inclui esta). */
  orderStations: KdsStationProgress[];
  itemCount: number;
};

export type KdsCounts = {
  open: number;
  preparing: number;
  ready: number;
  late: number;
  nearLate: number;
  activeItems: number;
  averageMinutes: number;
};

export type KdsStationLoad = {
  stationId: string;
  stationName: string;
  activeTickets: number;
  activeItems: number;
  late: number;
  /** 0..1+ sobre a capacidade estimada da praça. */
  load: number;
};

export type KdsPressure = {
  level: KdsPressureLevel;
  /** 0..1 — alimenta a barra visual. */
  score: number;
  /** Ex.: "14 itens · Grelha em 78%". Sempre explica o número. */
  detailParts: string[];
  stations: KdsStationLoad[];
};

export type KdsSuggestion = {
  id: string;
  kind: "overload" | "reorder" | "idle-station" | "ranking";
  text: string;
  /** Ticket que a sugestão referencia (para focar ao tocar). */
  ticketId?: string;
};

export type KdsSnapshot = {
  tickets: KdsTicketVM[];
  counts: KdsCounts;
  pressure: KdsPressure;
  stations: { id: string; name: string }[];
  /** Pedidos agrupados para a visão Passe (ordenados por urgência). */
  passOrders: KdsPassOrder[];
};

export type KdsPassOrder = {
  orderId: string;
  code: string;
  tableLabel: string;
  origin: KdsOrigin;
  /**
   * Quem vendeu. No passe ele vale ainda mais que no cartao: e ali que a
   * sacola sai, e "entregar para o motoboy do iFood" nao e a mesma coisa que
   * "chamar o cliente que pediu pelo link".
   */
  source: KdsSource;
  priority: boolean;
  allergy: string | null;
  createdAtMs: number;
  stations: (KdsStationProgress & { vm: KdsTicketVM })[];
  doneCount: number;
  totalCount: number;
  /** Todas as praças READY → pedido completo aguardando liberação. */
  complete: boolean;
  /**
   * Pedido de canal que espera o sinal de PRONTO (readyToPickup).
   *
   * Obrigatório em retirada — é ele que chama o cliente para buscar — e em
   * entrega do iFood avisa que a sacola está pronta para coleta. Antes disso
   * o único gatilho no sistema vivia no painel de detalhe do pedido, atrás de
   * uma permissão que o papel 'Cozinha' não tem: quem dava o passe não tinha
   * como disparar, e a sacola esperava no balcão.
   */
  channelReady: boolean;
};

/** Select orders by the current ticket scope without dropping their loaded
 * sibling stations or recomputing a falsely complete order from the slice. */
export function filterPassOrders(
  orders: KdsPassOrder[],
  tickets: readonly Pick<KdsTicketVM, "id">[],
): KdsPassOrder[] {
  const ids = new Set(tickets.map((ticket) => ticket.id));
  return orders.filter((order) =>
    order.stations.some((station) => ids.has(station.vm.id)),
  );
}

/** Capacidade estimada por praça quando não há configuração explícita. */
const STATION_SOFT_CAPACITY = 6;
/** Fração final do prazo em que o ticket entra em "atenção". */
const NEAR_LATE_FRACTION = 0.75;

const ALLERGY_PATTERN = /alerg|allerg|celiac|celíac/i;

function detectAllergy(ticket: KitchenTicket): string | null {
  for (const item of ticket.items ?? []) {
    const notes = item.orderItem?.notes;
    if (notes && ALLERGY_PATTERN.test(notes)) return notes;
  }
  const orderNote = ticket.order?.fulfillmentNote;
  if (orderNote && ALLERGY_PATTERN.test(orderNote)) return orderNote;
  return null;
}

/**
 * Alteração pós-envio (heurística honesta com os dados disponíveis): item
 * cancelado depois de enviado, ou atualizado bem depois do envio original.
 */
function detectChangedAfterSend(ticket: KitchenTicket): boolean {
  if (ticket.status === "DELIVERED") return false;
  for (const item of ticket.items ?? []) {
    const orderItem = item.orderItem;
    if (!orderItem) continue;
    if (orderItem.cancelledAt) return true;
    const sent = orderItem.sentAt ?? orderItem.createdAt;
    if (sent && orderItem.updatedAt) {
      const delta =
        new Date(orderItem.updatedAt).getTime() - new Date(sent).getTime();
      // Bump de status (start/ready) também toca updatedAt; só sinaliza
      // alteração quando o item ainda não avançou de estado.
      if (delta > 60_000 && orderItem.status === "SENT") return true;
    }
  }
  return false;
}

export function ticketOrigin(ticket: KitchenTicket): KdsOrigin {
  switch (ticket.order?.channel) {
    case "DELIVERY":
      return "delivery";
    case "TAKEAWAY":
      return "takeaway";
    case "COUNTER":
      return "counter";
    default:
      return "hall";
  }
}

/**
 * De ONDE o pedido veio — a leitura que faltava no cartao da cozinha.
 *
 * Origem ausente cai em `"internal"` e nao inventa marca: um ticket antigo, ou
 * uma resposta que nao trouxe o pedido, e da casa ate prova em contrario. O
 * erro barato e chamar um pedido do iFood de pedido da casa; o caro seria pintar
 * de iFood um pedido do balcao e a cozinha esperar um sinal de PRONTO que nunca
 * vai existir.
 */
export function ticketSource(ticket: KitchenTicket): KdsSource {
  switch (ticket.order?.origin) {
    case "IFOOD":
      return "ifood";
    case "NINETYNINE_FOOD":
      return "ninetyNineFood";
    case "PUBLIC_LINK":
      return "publicLink";
    default:
      return "internal";
  }
}

/**
 * Este ticket pertence a um pedido de canal que espera o sinal de PRONTO?
 *
 * A REGRA MORA EM `kds-pass-release.ts` (`channelReadySignalApplies`), UMA vez:
 * retirada, consumo no local, ou entrega que o proprio iFood coleta. Aqui so
 * se le o ticket. Recopiar as tres condicoes era o que deixava o cartao da
 * cozinha, a barra do detalhe e a linha da Central discordarem sobre o mesmo
 * pedido — a familia de defeito do 6374 e do 9547 na homologacao de
 * 11/09/2026.
 */
export function needsChannelReadySignal(ticket: KitchenTicket): boolean {
  const order = ticket.order;
  if (!order) return false;
  return channelReadySignalApplies({
    origin: order.origin,
    channel: order.channel,
    status: order.status,
    deliveredBy: order.channelLink?.deliveredBy,
  });
}

export function ticketCode(ticket: KitchenTicket): string {
  const raw = ticket.order?.code;
  if (raw) return raw.startsWith("#") ? raw : `#${raw}`;
  return `#${shortProductionId(ticket.orderId)}`;
}

/** Epoch ms de um instante ISO, ou null quando ausente ou ilegivel. */
function instantMs(value: string | null | undefined): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

export type KdsReadyClockMs = { dueMs: number; deadlineMs: number };

/**
 * O RELOGIO DA COMANDA (pronto pelo tempo, 15/11/2026): o "deve estar pronto"
 * e o prazo que o servidor congelou quando a comanda nasceu. Os dois andam
 * juntos (a CHECK do banco nao deixa um sem o outro); faltando qualquer um, a
 * comanda esta fora do relogio e o anel segue o tempo do produto, como hoje.
 * O cliente nunca recalcula o prazo: so le o que veio gravado.
 */
export function ticketReadyClock(
  ticket: KitchenTicket,
): KdsReadyClockMs | null {
  const dueMs = instantMs(ticket.readyDueAt);
  const deadlineMs = instantMs(ticket.readyDeadlineAt);
  return dueMs === null || deadlineMs === null ? null : { dueMs, deadlineMs };
}

const ACTIVE_STATUSES = new Set(["OPEN", "IN_PREPARATION", "READY"]);

export function isActiveStatus(status: KitchenTicket["status"]): boolean {
  return ACTIVE_STATUSES.has(status);
}

export function buildTicketVM(
  ticket: KitchenTicket,
  siblingsByOrder: Map<string, KitchenTicket[]>,
  fallbackPrepMinutes: number,
): KdsTicketVM {
  const prepMinutes = getTicketPrepMinutes(ticket, fallbackPrepMinutes);
  const startedAtMs = new Date(getTicketStartedAt(ticket)).getTime();
  const clock = ticketReadyClock(ticket);
  const siblings = siblingsByOrder.get(ticket.orderId) ?? [ticket];

  const orderStations: KdsStationProgress[] = siblings.map((sibling) => ({
    stationId: sibling.kitchenStationId,
    stationName:
      sibling.kitchenStation?.name ?? sibling.kitchenStationId.slice(-4),
    done: sibling.status === "READY" || sibling.status === "DELIVERED",
    active: sibling.status === "IN_PREPARATION",
  }));

  return {
    ticket,
    id: ticket.id,
    orderId: ticket.orderId,
    code: ticketCode(ticket),
    brandName: ticket.order?.brand?.name ?? null,
    tableLabel: getTableLabel(ticket),
    origin: ticketOrigin(ticket),
    source: ticketSource(ticket),
    waiterName: ticket.order?.session?.waiterName ?? null,
    stationId: ticket.kitchenStationId,
    stationName: ticket.kitchenStation?.name ?? null,
    status: ticket.status,
    priority: ticket.priority > 0,
    allergy: detectAllergy(ticket),
    changedAfterSend: detectChangedAfterSend(ticket),
    prepMinutes,
    startedAtMs,
    deadlineMs: clock?.deadlineMs ?? startedAtMs + prepMinutes * 60_000,
    readyDueMs: clock?.dueMs ?? null,
    orderStations,
    itemCount: (ticket.items ?? []).reduce(
      (total, item) => total + (item.orderItem?.quantity ?? 1),
      0,
    ),
  };
}

/**
 * O tom do anel. Comanda no relogio: normal ate "deve estar pronto", atencao
 * ate o prazo, atrasado depois, nos dois modos da filial. Fora do relogio, a
 * fracao final do tempo do produto, como sempre foi. `!= null` tambem aceita
 * o VM montado a mao sem o campo (testes e previas).
 */
export function ticketTimerTone(vm: KdsTicketVM, now: number): KdsTimerTone {
  if (vm.status === "READY" || vm.status === "DELIVERED") return "done";
  if (now >= vm.deadlineMs) return "late";
  if (vm.readyDueMs != null) {
    return now >= vm.readyDueMs ? "attention" : "normal";
  }
  const elapsed = now - vm.startedAtMs;
  const total = vm.deadlineMs - vm.startedAtMs;
  if (total > 0 && elapsed / total >= NEAR_LATE_FRACTION) return "attention";
  return "normal";
}

export function isTicketLateVM(vm: KdsTicketVM, now: number): boolean {
  return (
    (vm.status === "OPEN" || vm.status === "IN_PREPARATION") &&
    now >= vm.deadlineMs
  );
}

export function isTicketNearLateVM(vm: KdsTicketVM, now: number): boolean {
  return (
    (vm.status === "OPEN" || vm.status === "IN_PREPARATION") &&
    ticketTimerTone(vm, now) === "attention"
  );
}

/** Ordenação operacional: atrasado > prioridade > prazo mais próximo. */
export function sortTicketVMs(vms: KdsTicketVM[], now: number): KdsTicketVM[] {
  return [...vms].sort((a, b) => {
    const lateDiff =
      Number(isTicketLateVM(b, now)) - Number(isTicketLateVM(a, now));
    if (lateDiff !== 0) return lateDiff;
    const priorityDiff = Number(b.priority) - Number(a.priority);
    if (priorityDiff !== 0) return priorityDiff;
    return a.deadlineMs - b.deadlineMs;
  });
}

// ---- Foco: a fila responde "o que eu faco agora?" -------------------------

export type KdsFocusQueue = {
  /** O primeiro da fila, grande. `null` quando nao ha preparo ativo. */
  now: KdsTicketVM | null;
  /** Os dois seguintes, medios. */
  next: KdsTicketVM[];
  /** O resto, uma linha por ticket. */
  queue: KdsTicketVM[];
  /** Prontos aguardando saida: sairam da fila, nao da cozinha. */
  pass: KdsTicketVM[];
};

export const FOCUS_NEXT_COUNT = 2;

/**
 * Distribui a fila JA ORDENADA (`sortTicketVMs`: atrasado > prioridade >
 * prazo) nas tres alturas do Foco. Status nao muda o lugar do ticket: novo e
 * em preparo convivem na mesma fila; so quem esta PRONTO sai dela, para o
 * trilho do passe.
 */
export function buildFocusQueue(
  sorted: KdsTicketVM[],
  nextCount: number = FOCUS_NEXT_COUNT,
): KdsFocusQueue {
  const active = sorted.filter(
    (vm) => vm.status === "OPEN" || vm.status === "IN_PREPARATION",
  );
  const pass = sorted.filter((vm) => vm.status === "READY");
  // A SEGUIR que nao cabe na altura medida cai na FILA sem mudar a ordem.
  const next = Math.max(0, Math.min(FOCUS_NEXT_COUNT, nextCount));
  return {
    now: active[0] ?? null,
    next: active.slice(1, 1 + next),
    queue: active.slice(1 + next),
    pass,
  };
}

const RING_OPEN_PERCENT = 8;
const RING_PREPARING_BASE_PERCENT = 35;

/**
 * Quanto do anel esta preenchido (0..100). Novo mostra so um fio; comecar o
 * preparo enche um terco; cada item marcado feito enche o resto; pronto e o
 * anel inteiro. Itens cancelados nao contam.
 */
export function ticketRingPercent(vm: KdsTicketVM): number {
  if (vm.status === "READY" || vm.status === "DELIVERED") return 100;
  if (vm.status === "OPEN") return RING_OPEN_PERCENT;
  const items = (vm.ticket.items ?? []).filter(
    (item) => !item.orderItem?.cancelledAt,
  );
  const done = items.filter(
    (item) =>
      item.orderItem?.status === "READY" ||
      item.orderItem?.status === "DELIVERED",
  ).length;
  const fraction = items.length > 0 ? done / items.length : 0;
  return Math.round(
    RING_PREPARING_BASE_PERCENT +
      (100 - RING_PREPARING_BASE_PERCENT) * fraction,
  );
}

/**
 * Fracao do pavio que ainda resta (0..1): 1 quando o preparo acaba de comecar,
 * 0 no prazo ou depois dele. Prazo sem duracao (preparo zero) conta como
 * queimado.
 */
export function ticketFuseLeft(vm: KdsTicketVM, now: number): number {
  const total = vm.deadlineMs - vm.startedAtMs;
  if (total <= 0) return 0;
  const left = (vm.deadlineMs - now) / total;
  return Math.min(1, Math.max(0, left));
}

/** Estado em palavra (chave de i18n), porque o anel sozinho e cor e forma. */
export function kdsStateKey(status: KitchenTicket["status"]): string {
  if (status === "READY" || status === "DELIVERED")
    return "kds.focus.stateReady";
  if (status === "IN_PREPARATION") return "kds.focus.statePreparing";
  return "kds.focus.stateOpen";
}

export function filterTicketVMs(
  vms: KdsTicketVM[],
  status: KdsStatusFilter,
  stationId: string,
  extra: KdsExtraFilters,
  now: number,
): KdsTicketVM[] {
  return vms.filter((vm) => {
    if (status === "LATE") {
      if (!isTicketLateVM(vm, now)) return false;
    } else if (status !== "ALL" && vm.status !== status) {
      return false;
    }

    if (stationId !== "ALL" && vm.stationId !== stationId) return false;

    if (extra.origins.length > 0 && !extra.origins.includes(vm.origin)) {
      return false;
    }

    if (extra.flags.length > 0) {
      const matches = extra.flags.some((flag) => {
        if (flag === "priority") return vm.priority;
        if (flag === "allergy") return vm.allergy !== null;
        if (flag === "changed") return vm.changedAfterSend;
        return isTicketLateVM(vm, now);
      });
      if (!matches) return false;
    }

    return true;
  });
}

export function countExtraFilters(extra: KdsExtraFilters): number {
  return extra.origins.length + extra.flags.length;
}

/** Contadores para um subconjunto de tickets (ex.: praça pinada no kiosk). */
export function countsForTickets(vms: KdsTicketVM[], now: number): KdsCounts {
  let open = 0;
  let preparing = 0;
  let ready = 0;
  let late = 0;
  let nearLate = 0;
  let activeItems = 0;
  let elapsedTotal = 0;

  for (const vm of vms) {
    if (vm.status === "OPEN") open += 1;
    if (vm.status === "IN_PREPARATION") preparing += 1;
    if (vm.status === "READY") ready += 1;
    if (isTicketLateVM(vm, now)) late += 1;
    else if (isTicketNearLateVM(vm, now)) nearLate += 1;
    if (vm.status === "OPEN" || vm.status === "IN_PREPARATION") {
      activeItems += vm.itemCount;
    }
    elapsedTotal += Math.max(0, now - vm.startedAtMs);
  }

  return {
    open,
    preparing,
    ready,
    late,
    nearLate,
    activeItems,
    averageMinutes:
      vms.length > 0 ? Math.round(elapsedTotal / vms.length / 60_000) : 0,
  };
}

function buildPressure(
  vms: KdsTicketVM[],
  counts: KdsCounts,
  now: number,
): KdsPressure {
  const byStation = new Map<string, KdsStationLoad>();

  for (const vm of vms) {
    if (vm.status !== "OPEN" && vm.status !== "IN_PREPARATION") continue;
    const key = vm.stationId || "none";
    const entry = byStation.get(key) ?? {
      stationId: key,
      stationName: vm.stationName ?? "—",
      activeTickets: 0,
      activeItems: 0,
      late: 0,
      load: 0,
    };
    entry.activeTickets += 1;
    entry.activeItems += vm.itemCount;
    if (isTicketLateVM(vm, now)) entry.late += 1;
    byStation.set(key, entry);
  }

  const stations = [...byStation.values()]
    .map((station) => ({
      ...station,
      load: station.activeTickets / STATION_SOFT_CAPACITY,
    }))
    .sort((a, b) => b.load - a.load);

  const hottest = stations[0];
  const queueLoad = Math.min(counts.activeItems / 18, 1);
  const lateLoad = Math.min(counts.late / 3, 1);
  const nearLoad = Math.min(counts.nearLate / 4, 1);
  const stationLoad = hottest ? Math.min(hottest.load, 1) : 0;
  const score = Math.min(
    1,
    queueLoad * 0.35 + lateLoad * 0.35 + nearLoad * 0.15 + stationLoad * 0.15,
  );

  const level: KdsPressureLevel =
    counts.late >= 3 || score >= 0.85
      ? "critical"
      : counts.late >= 1 || score >= 0.6
        ? "high"
        : score >= 0.3
          ? "medium"
          : "low";

  const detailParts: string[] = [];
  if (hottest && hottest.load >= 0.5) {
    detailParts.push(
      `${hottest.stationName} ${Math.round(hottest.load * 100)}%`,
    );
  }
  if (counts.nearLate > 0) detailParts.push(`≈${counts.nearLate}`);

  return { level, score, detailParts, stations };
}

export function buildSnapshot(
  tickets: KitchenTicket[],
  now: number,
  fallbackPrepMinutes: number,
  locale: string,
): KdsSnapshot {
  const active = tickets.filter((ticket) => isActiveStatus(ticket.status));

  const siblingsByOrder = new Map<string, KitchenTicket[]>();
  for (const ticket of active) {
    const list = siblingsByOrder.get(ticket.orderId) ?? [];
    list.push(ticket);
    siblingsByOrder.set(ticket.orderId, list);
  }

  const vms = active.map((ticket) =>
    buildTicketVM(ticket, siblingsByOrder, fallbackPrepMinutes),
  );

  const counts = countsForTickets(vms, now);

  const stations = new Map<string, string>();
  for (const vm of vms) {
    if (vm.stationId) {
      stations.set(vm.stationId, vm.stationName ?? vm.stationId.slice(-4));
    }
  }

  // Visão Passe: um pedido por linha, praças agregadas.
  const passMap = new Map<string, KdsPassOrder>();
  for (const vm of vms) {
    const entry = passMap.get(vm.orderId) ?? {
      orderId: vm.orderId,
      code: vm.code,
      tableLabel: vm.tableLabel,
      origin: vm.origin,
      source: vm.source,
      priority: false,
      allergy: null,
      createdAtMs: new Date(vm.ticket.createdAt).getTime(),
      stations: [],
      doneCount: 0,
      totalCount: 0,
      complete: false,
      channelReady: needsChannelReadySignal(vm.ticket),
    };
    entry.priority = entry.priority || vm.priority;
    entry.allergy = entry.allergy ?? vm.allergy;
    entry.stations.push({
      stationId: vm.stationId,
      stationName: vm.stationName ?? vm.stationId.slice(-4),
      done: vm.status === "READY",
      active: vm.status === "IN_PREPARATION",
      vm,
    });
    passMap.set(vm.orderId, entry);
  }
  const passOrders = [...passMap.values()].map((entry) => {
    const doneCount = entry.stations.filter((station) => station.done).length;
    return {
      ...entry,
      doneCount,
      totalCount: entry.stations.length,
      complete:
        entry.stations.length > 0 && doneCount === entry.stations.length,
    };
  });
  passOrders.sort((a, b) => {
    const completeDiff = Number(b.complete) - Number(a.complete);
    if (completeDiff !== 0) return completeDiff;
    const priorityDiff = Number(b.priority) - Number(a.priority);
    if (priorityDiff !== 0) return priorityDiff;
    return a.createdAtMs - b.createdAtMs;
  });

  return {
    tickets: vms,
    counts,
    pressure: buildPressure(vms, counts, now),
    stations: [...stations.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, locale)),
    passOrders,
  };
}

/**
 * Sugestões operacionais da Sinapse. Prioriza o ranking do spine (dado real e
 * auditável); complementa com heurísticas locais determinísticas. Nunca
 * reordena nada sozinha — só recomenda.
 */
export function buildSuggestions(
  snapshot: KdsSnapshot,
  ranking: RankedKitchenItem[] | undefined,
  now: number,
  t: (key: string, options?: Record<string, unknown>) => string,
): KdsSuggestion[] {
  const suggestions: KdsSuggestion[] = [];

  const rankedUrgent = (ranking ?? []).find((item) => item.overdueMinutes > 0);
  if (rankedUrgent) {
    const vm = snapshot.tickets.find((candidate) =>
      (candidate.ticket.items ?? []).some(
        (item) => item.orderItemId === rankedUrgent.orderItemId,
      ),
    );
    suggestions.push({
      id: `rank-${rankedUrgent.orderItemId}`,
      kind: "ranking",
      ticketId: vm?.id,
      text: t("kds.sinapse.ranked", {
        product: rankedUrgent.productName ?? t("kds.sinapse.item"),
        minutes: rankedUrgent.overdueMinutes,
      }),
    });
  }

  const hottest = snapshot.pressure.stations[0];
  if (hottest && hottest.load >= 0.85) {
    const minutes = Math.max(
      2,
      Math.round(
        hottest.activeItems * (snapshot.counts.averageMinutes || 6) * 0.2,
      ),
    );
    suggestions.push({
      id: `overload-${hottest.stationId}`,
      kind: "overload",
      text: t("kds.sinapse.overload", {
        station: hottest.stationName,
        percent: Math.round(hottest.load * 100),
        minutes,
      }),
    });
  }

  // Reordenação: um ticket ABERTO com prazo mais apertado que outro aberto
  // mais antigo — começar pelo mais urgente evita dois atrasos.
  const openByDeadline = snapshot.tickets
    .filter((vm) => vm.status === "OPEN")
    .sort((a, b) => a.deadlineMs - b.deadlineMs);
  if (openByDeadline.length >= 2) {
    const urgent = openByDeadline[0];
    const older = openByDeadline
      .slice(1)
      .find(
        (vm) =>
          new Date(vm.ticket.createdAt).getTime() <
          new Date(urgent.ticket.createdAt).getTime(),
      );
    if (older && urgent.deadlineMs - now < 5 * 60_000) {
      suggestions.push({
        id: `reorder-${urgent.id}`,
        kind: "reorder",
        ticketId: urgent.id,
        text: t("kds.sinapse.reorder", {
          first: urgent.code,
          second: older.code,
        }),
      });
    }
  }

  // Praça livre com item aguardando em pedido multi-praça.
  const loaded = new Set(
    snapshot.pressure.stations
      .filter((station) => station.activeTickets > 0)
      .map((station) => station.stationId),
  );
  const idleCandidate = snapshot.tickets.find(
    (vm) =>
      vm.status === "OPEN" &&
      !loaded.has(vm.stationId) &&
      vm.orderStations.length > 1,
  );
  if (idleCandidate && idleCandidate.stationName) {
    suggestions.push({
      id: `idle-${idleCandidate.id}`,
      kind: "idle-station",
      ticketId: idleCandidate.id,
      text: t("kds.sinapse.idle", {
        station: idleCandidate.stationName,
        code: idleCandidate.code,
      }),
    });
  }

  return suggestions.slice(0, 2);
}

/** "06:42" a partir de ms. */
export function formatElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/** Horario da filial para o prazo. Locale e fuso sao sempre explicitos. */
export function formatDeadline(
  deadlineMs: number,
  locale: string,
  timeZone: string,
): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(deadlineMs));
}
