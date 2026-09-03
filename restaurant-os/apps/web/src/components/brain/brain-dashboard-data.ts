/* -------------------------------------------------------------------------- */
/* Painel "Cerebro Operacional" (tela de fora) — camada de dados.              */
/* Tudo aqui vem de entidades reais; onde nao existe um dado real equivalente  */
/* (ex.: canal de entrega, meta de pedidos/hora), o campo e omitido em vez de  */
/* inventado.                                                                  */
/* -------------------------------------------------------------------------- */

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../auth/auth-context";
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
  /** Media do tempo de preparo cadastrado desses mesmos itens. */
  targetMin: number | null;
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
  const targetMin = item?.product?.preparationTimeMinutes ?? 12;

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
    progress: Math.min(1, elapsedSec / 60 / Math.max(1, targetMin)),
  };
}

export function useBrainDashboard(
  token: string | null,
  brain: BrainState | null,
  realtimeActive = false,
): BrainDashboardData {
  const { t } = useTranslation();
  const { user } = useAuth();
  const permissions = user?.permissions ?? [];
  const has = (perm: string) => permissions.includes(perm);
  const canViewCash = has("cash_register.view");

  // Tempo real de verdade: com socket conectado, quem atualiza e a invalidacao
  // por evento (realtime-query-router); o polling vira so fallback offline.
  const tablesQuery = useQuery({
    queryKey: ["tables"],
    queryFn: () => api.tables(token as string),
    enabled: Boolean(token && has("table.view")),
    refetchInterval: realtimeActive ? false : 5_000,
  });
  const kitchenQuery = useQuery({
    queryKey: ["kitchen", "tickets", "dashboard"],
    queryFn: () =>
      api.kitchenTickets(token as string, { includeFinished: true }),
    enabled: Boolean(token && has("kitchen.queue.view")),
    refetchInterval: realtimeActive ? false : 5_000,
  });
  const barQuery = useQuery({
    queryKey: ["bar", "tickets", "dashboard"],
    queryFn: () => api.barTickets(token as string, { includeFinished: true }),
    enabled: Boolean(token && has("bar.queue.view")),
    refetchInterval: realtimeActive ? false : 5_000,
  });
  const shiftCurrentQuery = useQuery({
    queryKey: ["shift-current", "brain"],
    queryFn: () => api.shiftCurrent(token as string),
    enabled: Boolean(token && canViewCash),
    refetchInterval: realtimeActive ? false : 15_000,
  });
  const shiftsQuery = useQuery({
    queryKey: ["shifts"],
    queryFn: () => api.shifts(token as string),
    enabled: Boolean(token && canViewCash),
    refetchInterval: realtimeActive ? false : 60_000,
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
    let pedidosSent = 0;
    let pedidosInPrep = 0;
    let ordersLastHour = 0;
    const now = Date.now();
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
      for (const order of session.orders ?? []) {
        if (order.status === "SENT") pedidosSent++;
        else if (
          order.status === "IN_PREPARATION" ||
          order.status === "PARTIALLY_READY"
        )
          pedidosInPrep++;
        if (
          order.status !== "DRAFT" &&
          now - new Date(order.createdAt).getTime() < 3_600_000
        )
          ordersLastHour++;
      }
    }
    const pedidosAtivos = pedidosSent + pedidosInPrep;
    const pedidosSubLabel =
      pedidosAtivos > 0
        ? t("brain.data.ordersSubLabel", {
            sent: pedidosSent,
            preparing: pedidosInPrep,
          })
        : t("brain.data.noActiveOrders");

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

    const overdueCount = emPreparo.filter((ticket) => {
      const targetMin =
        ticket.items?.[0]?.orderItem?.product?.preparationTimeMinutes ?? 12;
      return getTicketElapsedSeconds(ticket) / 60 > targetMin;
    }).length;

    // Tempo MEDIDO na bancada contra o alvo dos mesmos itens. O alvo so conta
    // quando esta cadastrado: um padrao chutado viraria "acima do normal"
    // inventado, que e exatamente o que a tela nao pode dizer.
    const prepSamples = emPreparo.map((ticket) => ({
      elapsedMin: getTicketElapsedSeconds(ticket) / 60,
      targetMin:
        ticket.items?.[0]?.orderItem?.product?.preparationTimeMinutes ?? null,
    }));
    const withTarget = prepSamples.filter((sample) => sample.targetMin != null);
    const avgPrepMin =
      prepSamples.length > 0
        ? prepSamples.reduce((sum, sample) => sum + sample.elapsedMin, 0) /
          prepSamples.length
        : null;
    const targetMin =
      withTarget.length > 0
        ? withTarget.reduce(
            (sum, sample) => sum + (sample.targetMin as number),
            0,
          ) / withTarget.length
        : null;

    // ---- Caixa ----
    let aguardPgtoCents = 0;
    for (const table of tables) {
      const bill = table.sessions?.[0]?.bill;
      if (
        table.status === "WAITING_PAYMENT" ||
        bill?.status === "PAYMENT_REQUESTED" ||
        bill?.status === "PARTIALLY_PAID"
      ) {
        aguardPgtoCents += Math.max(
          0,
          (bill?.totalCents ?? 0) - (bill?.paidCents ?? 0),
        );
      }
    }

    // ---- Faturamento do turno vs media real dos ultimos turnos ----
    const shiftCurrent = shiftCurrentSource.data ?? null;
    const pastShifts = (shiftsQuery.data ?? []).filter(
      (s) => s.shift.id !== shiftCurrent?.shift.id,
    );
    const avgGross =
      pastShifts.length > 0
        ? pastShifts.reduce((sum, s) => sum + s.totals.grossPaymentsCents, 0) /
          pastShifts.length
        : null;
    const faturamentoCents = shiftCurrent?.totals.grossPaymentsCents ?? 0;
    // Com o caixa fora do ar, `faturamentoCents` e zero por falta de leitura,
    // nao por falta de venda: comparar esse zero com a media daria "-100%".
    const faturamentoVsMediaPct =
      readable(shiftCurrentSource) && avgGross && avgGross > 0
        ? Math.round(((faturamentoCents - avgGross) / avgGross) * 100)
        : null;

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
        emPreparoNoPrazo: active.length - overdueCount,
        prontos: pronto.length,
        prontosSubLabel:
          pronto.length > 0
            ? t("brain.data.awaitingPickup")
            : t("brain.data.noneReadyNow"),
        aguardPgto: pulse.payment,
        aguardPgtoCents,
        faturamentoCents,
        faturamentoVsMediaPct,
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
        targetMin: targetMin == null ? null : Math.round(targetMin),
      },
      // Sem leitura do caixa (permissao, carregando, erro, sem rede) o turno
      // e desconhecido — nunca "fechado" por falta de resposta.
      shiftState: !readable(shiftCurrentSource)
        ? "unknown"
        : shiftCurrent
          ? "open"
          : "closed",
      shiftOpenedAt: shiftCurrent?.period.openedAt ?? null,
      isLoading,
      sources: {
        tables: tablesSource,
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
    shiftsQuery.data,
    brain,
    t,
  ]);
}
