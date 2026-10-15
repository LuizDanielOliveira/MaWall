/* -------------------------------------------------------------------------- */
/* Painel "Cerebro Operacional" (tela de fora) — camada de dados.              */
/* Tudo aqui vem de entidades reais; onde nao existe um dado real equivalente  */
/* (ex.: canal de entrega, meta de pedidos/hora), o campo e omitido em vez de  */
/* inventado.                                                                  */
/* -------------------------------------------------------------------------- */

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../auth/use-auth";
import {
  api,
  type BrainState,
  type KitchenTicket,
  type RestaurantTable,
} from "../../lib/api";
import { readable, useSource, type Source } from "./brain-sources";
import { salonPulse, tableMeta } from "../../lib/floor-intel";
import { formatDuration, minutesSince } from "../../ui/formatters";
import {
  getTableLabel,
  getTicketElapsedSeconds,
  getTicketPrepMinutes,
} from "../production/production.utils";

export type FlowTicket = {
  id: string;
  code: string;
  name: string;
  table: string;
  elapsedLabel: string;
  progress: number;
};

export type KitchenFlow = {
  fila: FlowTicket[];
  emPreparo: FlowTicket[];
  pronto: FlowTicket[];
  servido: FlowTicket[];
};

export type BrainMetrics = {
  mesasAbertas: number;
  mesasEmAtencao: number;
  pedidosAtivos: number;
  pedidosSubLabel: string;
  emPreparo: number;
  emPreparoNoPrazo: number;
  prontos: number;
  prontosSubLabel: string;
  aguardPgto: number;
  aguardPgtoCents: number;
  faturamentoCents: number;
  faturamentoVsMediaPct: number | null;
  paymentAmountsKnown: boolean;
};

export type BrainVitals = {
  cargaCozinhaPct: number;
  pratosAtivos: number;
  ocupacaoSalaoPct: number;
  guests: number;
  totalSeats: number;
  filaPagamento: number;
  ritmoPedidos: number;
};

/**
 * Cozinha em MINUTOS, nao so em contagem.
 *
 * "14 pratos ativos" nao responde a pergunta que o gestor faz ("a cozinha esta
 * atrasando?"). O que responde e o tempo medido agora contra o alvo dos MESMOS
 * itens que estao na bancada — por isso os dois viajam juntos, e por isso
 * `targetMin` e nulo quando nenhum item em preparo tem alvo cadastrado: sem
 * alvo nao existe "acima do normal", existe apenas um numero solto.
 */
export type BrainKitchenLoad = {
  activeCount: number;
  overdueCount: number;
  /** Media do tempo decorrido dos itens em preparo agora. */
  avgPrepMin: number | null;
  /** Media da meta somente no grupo com meta cadastrada. */
  targetMin: number | null;
  /** Tempo atual medio nesse MESMO grupo, nunca incluindo tickets sem meta. */
  matchedAvgPrepMin: number | null;
  withTargetCount: number;
  withoutTargetCount: number;
};

type ProductionTickets = Awaited<ReturnType<typeof api.kitchenTickets>>;
type ShiftCurrentReading = Awaited<ReturnType<typeof api.shiftCurrent>>;

/**
 * O ESTADO de cada consulta que alimenta a leitura, ao lado do dado.
 *
 * Ate 02/09/2026 este hook devolvia `tablesQuery.data ?? []` e descartava
 * `isError`/`isPaused`: a tela recebia uma lista vazia tanto quando o salao
 * estava vazio quanto quando a API tinha caido, e chamava as duas de "zero
 * mesas". O envelope (brain-sources.ts) carrega o estado junto; quem julga o
 * turno le o estado antes do numero, e um vazio so vira medicao quando a
 * fonte disser `ready` ou `stale`.
 */
export type BrainDashboardSources = {
  /** Salao: mesas, pedidos e contas a pagar. Obrigatoria. */
  tables: Source<RestaurantTable[]>;
  orders: Source<BrainState>;
  /** Cozinha: tickets em preparo. Obrigatoria. */
  kitchen: Source<ProductionTickets>;
  /** Bar: completa a carga de producao. Contextual. */
  bar: Source<ProductionTickets>;
  /** Caixa: turno aberto e faturamento. Contextual. */
  shiftCurrent: Source<ShiftCurrentReading>;
};

export type BrainDashboardData = {
  metrics: BrainMetrics;
  vitals: BrainVitals;
  kitchenFlow: KitchenFlow;
  kitchenLoad: BrainKitchenLoad;
  shiftState: "open" | "closed" | "unknown";
  /** Quando o turno aberto comecou. Nulo quando nao ha turno ou permissao. */
  shiftOpenedAt: string | null;
  /** Mesas por estado, para o salao em miniatura do Turno. */
  floor?: {
    occupied: number;
    service: number;
    payment: number;
    dirty: number;
    free: number;
  };
  isLoading: boolean;
  sources: BrainDashboardSources;
};

function shortCode(id: string): string {
  return `#${id.slice(-4).toUpperCase()}`;
}

function elapsedLabel(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

type Translator = (key: string, options?: Record<string, unknown>) => string;

function ticketToFlow(t: Translator, ticket: KitchenTicket): FlowTicket {
  const item = ticket.items?.[0]?.orderItem;
  const extra = (ticket.items?.length ?? 0) - 1;
  const name = item?.product?.name
    ? item.product.name + (extra > 0 ? ` +${extra}` : "")
    : t("waiter.common.itemFallback");
  const targetMin = getTicketPrepMinutes(ticket, Number.NaN);

  // Servido: mostra "ha X" desde a entrega (humanizado), barra cheia.
  if (ticket.status === "DELIVERED" && ticket.deliveredAt) {
    const agoSec = Math.max(
      0,
      Math.floor((Date.now() - new Date(ticket.deliveredAt).getTime()) / 1000),
    );
    return {
      id: ticket.id,
      code: shortCode(ticket.orderId),
      name,
      table: getTableLabel(ticket),
      elapsedLabel:
        agoSec < 90
          ? t("brain.data.agoTime", { time: elapsedLabel(agoSec) })
          : formatDuration(minutesSince(ticket.deliveredAt)),
      progress: 1,
    };
  }

  const elapsedSec = getTicketElapsedSeconds(ticket);
  return {
    id: ticket.id,
    code: shortCode(ticket.orderId),
    name,
    table: getTableLabel(ticket),
    elapsedLabel: elapsedLabel(elapsedSec),
    progress: Number.isFinite(targetMin)
      ? Math.min(1, elapsedSec / 60 / targetMin)
      : 0,
  };
}

export function useBrainDashboard(
  token: string | null,
  brain: BrainState | null,
  realtimeActive = false,
  brainSource: Source<BrainState> = { state: "off", data: null },
  nowMs = Date.now(),
): BrainDashboardData {
  const { t } = useTranslation();
  const { user } = useAuth();
  const permissions = user?.permissions ?? [];
  const has = (perm: string) => permissions.includes(perm);
  const canViewCash = has("cash_register.view");
  const canViewBill = has("bill.view");

  // Eventos atualizam leituras saudaveis. Uma falha precisa de recuperacao
  // mesmo com socket conectado: nao depende de chegar um novo pedido.
  const refetchInterval =
    (fallbackMs: number) =>
    (query: { state: { status: string; fetchFailureCount: number } }) =>
      !realtimeActive
        ? fallbackMs
        : query.state.status === "error" || query.state.fetchFailureCount > 0
          ? 30_000
          : false;
  const tablesQuery = useQuery({
    queryKey: ["tables"],
    queryFn: () => api.tables(token as string),
    enabled: Boolean(token && has("table.view")),
    refetchInterval: refetchInterval(5_000),
  });
  const kitchenQuery = useQuery({
    queryKey: ["kitchen", "tickets", "dashboard"],
    queryFn: () => api.kitchenTickets(token as string, { view: "dashboard" }),
    enabled: Boolean(token && has("kitchen.queue.view")),
    refetchInterval: refetchInterval(5_000),
  });
  const barQuery = useQuery({
    queryKey: ["bar", "tickets", "dashboard"],
    queryFn: () => api.barTickets(token as string, { view: "dashboard" }),
    enabled: Boolean(token && has("bar.queue.view")),
    refetchInterval: refetchInterval(5_000),
  });
  const shiftCurrentQuery = useQuery({
    queryKey: ["shift-current", "brain"],
    queryFn: () => api.shiftCurrent(token as string),
    enabled: Boolean(token && canViewCash),
    refetchInterval: refetchInterval(15_000),
  });

  // Sem usuario nao ha permissao para consultar: a fonte fica `off` (ainda nao
  // lida), nao `forbidden`. Com usuario e sem a permissao, e `forbidden` —
  // "voce nao ve" e "ainda nao li" sao respostas diferentes para a tela.
  const permitted = (perm: string) => (user ? has(perm) : undefined);
  const tablesSource = useSource(tablesQuery, {
    enabled: Boolean(token && has("table.view")),
    permitted: permitted("table.view"),
  });
  const kitchenSource = useSource(kitchenQuery, {
    enabled: Boolean(token && has("kitchen.queue.view")),
    permitted: permitted("kitchen.queue.view"),
  });
  const barSource = useSource(barQuery, {
    enabled: Boolean(token && has("bar.queue.view")),
    permitted: permitted("bar.queue.view"),
  });
  const shiftCurrentSource = useSource(shiftCurrentQuery, {
    enabled: Boolean(token && canViewCash),
    permitted: permitted("cash_register.view"),
  });

  return useMemo(() => {
    const tables: RestaurantTable[] = tablesSource.data ?? [];
    // Producao completa: cozinha + bar (o cerebro conta os dois na carga).
    const kitchenTickets = [
      ...(kitchenSource.data ?? []),
      ...(barSource.data ?? []),
    ];
    const pulse = salonPulse(tables);

    // ---- Mesas / pedidos ----
    let mesasEmAtencao = 0;
    const now = nowMs;
    for (const table of tables) {
      const session = table.sessions?.[0];
      if (!session) continue;
      const meta = tableMeta(table);
      if (
        meta.preparing > 0 ||
        meta.ready > 0 ||
        table.status === "WAITING_SERVICE"
      )
        mesasEmAtencao++;
    }
    const orderReading = readable(brainSource)
      ? brainSource.data?.orders
      : null;
    const pedidosAtivos = orderReading?.activeCount ?? 0;
    const ordersLastHour = orderReading?.createdLastHour ?? 0;
    const pedidosSubLabel = t("shift.domain.orders.active");

    // ---- Cozinha (producao) ----
    const active = kitchenTickets.filter(
      (ticket) =>
        ticket.status !== "DELIVERED" && ticket.status !== "CANCELLED",
    );
    const fila = active.filter((ticket) => ticket.status === "OPEN");
    const emPreparo = active.filter(
      (ticket) => ticket.status === "IN_PREPARATION",
    );
    const pronto = active.filter((ticket) => ticket.status === "READY");
    // Servido: so entregas recentes (ultimas 2h) — e um quadro vivo, nao historico.
    const servido = kitchenTickets
      .filter(
        (ticket) =>
          ticket.status === "DELIVERED" &&
          ticket.deliveredAt &&
          now - new Date(ticket.deliveredAt).getTime() < 2 * 3_600_000,
      )
      .sort((a, b) => (a.deliveredAt! < b.deliveredAt! ? 1 : -1))
      .slice(0, 6);

    const prepSamples = emPreparo.map((ticket) => ({
      elapsedMin: getTicketElapsedSeconds(ticket, now) / 60,
      targetMin: getTicketPrepMinutes(ticket, Number.NaN),
    }));
    const withTarget = prepSamples.filter((sample) =>
      Number.isFinite(sample.targetMin),
    );
    const average = (
      samples: typeof prepSamples,
      field: "elapsedMin" | "targetMin",
    ) =>
      samples.length
        ? samples.reduce((sum, sample) => sum + sample[field], 0) /
          samples.length
        : null;
    const avgPrepMin = average(prepSamples, "elapsedMin");
    const matchedAvgPrepMin = average(withTarget, "elapsedMin");
    const targetMin = average(withTarget, "targetMin");
    const overdueCount = withTarget.filter(
      (sample) => sample.elapsedMin > sample.targetMin,
    ).length;

    // ---- Caixa ----
    let aguardPgtoCents = 0;
    let paymentAmountsKnown = canViewBill;
    for (const table of tables) {
      const bill = table.sessions?.[0]?.bill;
      if (
        table.status === "WAITING_PAYMENT" ||
        bill?.status === "PAYMENT_REQUESTED" ||
        bill?.status === "PARTIALLY_PAID"
      ) {
        if (
          typeof bill?.totalCents !== "number" ||
          typeof bill?.paidCents !== "number"
        )
          paymentAmountsKnown = false;
        aguardPgtoCents += Math.max(
          0,
          (bill?.totalCents ?? 0) - (bill?.paidCents ?? 0),
        );
      }
    }

    // Full historical shifts are not a comparable elapsed-service window.
    const shiftCurrent = shiftCurrentSource.data ?? null;
    const faturamentoCents = shiftCurrent?.totals.grossPaymentsCents ?? 0;
    const faturamentoVsMediaPct = null;

    // ---- Sinais vitais ----
    const totalSeats = tables.reduce((sum, t) => sum + t.capacity, 0);
    const cargaCozinhaPct = Math.min(
      100,
      (brain?.stages.find((s) => s.id === "cozinha")?.count ?? 0) * 12 +
        (brain?.stages.find((s) => s.id === "prontos")?.count ?? 0) * 6,
    );

    const isLoading =
      tablesQuery.isLoading || kitchenQuery.isLoading || barQuery.isLoading;

    return {
      metrics: {
        mesasAbertas: pulse.occupied + pulse.service + pulse.payment,
        mesasEmAtencao,
        pedidosAtivos,
        pedidosSubLabel,
        emPreparo: active.length,
        emPreparoNoPrazo: withTarget.length - overdueCount,
        prontos: pronto.length,
        prontosSubLabel:
          pronto.length > 0
            ? t("brain.data.awaitingPickup")
            : t("brain.data.noneReadyNow"),
        aguardPgto: pulse.payment,
        aguardPgtoCents,
        faturamentoCents,
        faturamentoVsMediaPct,
        paymentAmountsKnown,
      },
      vitals: {
        cargaCozinhaPct,
        pratosAtivos: active.length,
        ocupacaoSalaoPct: pulse.occupancyPct,
        guests: pulse.guests,
        totalSeats,
        filaPagamento: pulse.payment,
        ritmoPedidos: ordersLastHour,
      },
      kitchenFlow: {
        fila: fila.map((ticket) => ticketToFlow(t, ticket)),
        emPreparo: emPreparo.map((ticket) => ticketToFlow(t, ticket)),
        pronto: pronto.map((ticket) => ticketToFlow(t, ticket)),
        servido: servido.map((ticket) => ticketToFlow(t, ticket)),
      },
      kitchenLoad: {
        activeCount: active.length,
        overdueCount,
        avgPrepMin: avgPrepMin == null ? null : Math.round(avgPrepMin),
        targetMin,
        matchedAvgPrepMin,
        withTargetCount: withTarget.length,
        withoutTargetCount: prepSamples.length - withTarget.length,
      },
      // Sem leitura do caixa (permissao, carregando, erro, sem rede) o turno
      // e desconhecido — nunca "fechado" por falta de resposta.
      shiftState: !readable(shiftCurrentSource)
        ? "unknown"
        : shiftCurrent
          ? "open"
          : "closed",
      shiftOpenedAt: shiftCurrent?.period.openedAt ?? null,
      floor: {
        occupied: pulse.occupied,
        service: pulse.service,
        payment: pulse.payment,
        dirty: pulse.dirty,
        free: pulse.free,
      },
      isLoading,
      sources: {
        tables: tablesSource,
        orders: orderReading
          ? brainSource
          : { ...brainSource, state: "unavailable" },
        kitchen: kitchenSource,
        bar: barSource,
        shiftCurrent: shiftCurrentSource,
      },
    };
  }, [
    tablesSource,
    tablesQuery.isLoading,
    kitchenSource,
    kitchenQuery.isLoading,
    barSource,
    barQuery.isLoading,
    shiftCurrentSource,
    brainSource,
    canViewBill,
    nowMs,
    brain,
    t,
  ]);
}
