import type { TFunction } from "i18next";
import { tableHasReadyToServe } from "../../lib/ready-to-serve.js";
import { formatCurrency } from "../../ui/formatters";
import type { SalonTableTelemetry } from "./SalonLiveScene";
import { statusLabelOf, stateToneVar, type SalonRow } from "./salon-view-model";

/**
 * Telemetria por mesa para a cena viva do salao. E o corpo do `useMemo`
 * `liveTelemetry` de `SalonView.tsx`, movido byte a byte em 06/09/2026: uma
 * funcao pura das sete dependencias que o memo ja declarava (o array de
 * dependencias da tela nao mudou). Sem React aqui.
 */
export function buildSalonTelemetry({
  rows,
  t,
  showTimers,
  showCustomerName,
  showReservationBadges,
  aiTableIds,
  reservedTableIds,
}: {
  rows: readonly SalonRow[];
  t: TFunction;
  showTimers: boolean;
  showCustomerName: boolean;
  showReservationBadges: boolean;
  aiTableIds: ReadonlySet<string>;
  reservedTableIds: ReadonlySet<string>;
}): Map<string, SalonTableTelemetry> {
  const telemetry = new Map<string, SalonTableTelemetry>();
  for (const { table, meta, risk, heat, prediction } of rows) {
    const occupied = meta.occupied;

    // Segunda linha do no, por estado (spec): livre = lugares; aguardando =
    // tempo; producao/pronto = etapa; conta = valor; limpeza/bloqueio = puro.
    const openOrders =
      table.sessions?.find((session) => session.status === "OPEN")?.orders ??
      [];
    const producing = openOrders.some(
      (order) =>
        order.status === "SENT" ||
        order.status === "IN_PREPARATION" ||
        order.status === "PARTIALLY_READY",
    );
    // "Pronto" e a regra unica de `lib/ready-to-serve`, a mesma da fila de
    // Mesas e do garcom: basta um prato no passe, mesmo com o pedido ainda
    // `PARTIALLY_READY`.
    const readyToServe = tableHasReadyToServe(table);
    let detailLabel: string;
    // Estado OPERACIONAL (inclui producao/pronto): dirige cor, icone e texto.
    let stateKey: SalonTableTelemetry["stateKey"];
    let stateLabel = statusLabelOf(t, table.status);
    /*
     * PRECEDENCIA, decisao do dono em 24/09/2026: pronto vence conta pedida,
     * que vence chamado — a MESMA ordem da fila de Mesas (`table-urgency.ts`).
     * Prato no passe esfria; a conta e o chamado nao somem, porque o anel de
     * atencao (`attention`, abaixo) le o status da mesa e nao o estado. O que
     * sai do no enquanto houver prato no passe e o valor da conta na segunda
     * linha.
     */
    if (table.status === "AVAILABLE") {
      detailLabel = t("floor.scene.seats", { count: table.capacity });
      stateKey = "free";
    } else if (occupied && readyToServe) {
      detailLabel = showTimers ? meta.elapsedLabel : "";
      stateKey = "ready";
      stateLabel = t("floor.state.ready");
    } else if (table.status === "WAITING_PAYMENT") {
      detailLabel = `${formatCurrency(meta.billCents)} · ${meta.elapsedLabel}`;
      stateKey = "payment";
    } else if (table.status === "WAITING_SERVICE") {
      detailLabel = `${meta.elapsedLabel}`;
      stateKey = "waiting";
    } else if (occupied && producing) {
      detailLabel = showTimers ? meta.elapsedLabel : "";
      stateKey = "producing";
      stateLabel = t("floor.state.producing");
    } else if (occupied) {
      detailLabel = `${showTimers ? `${meta.elapsedLabel} · ` : ""}${formatCurrency(meta.billCents)}`;
      stateKey = "occupied";
    } else if (table.status === "DIRTY") {
      detailLabel = statusLabelOf(t, table.status);
      stateKey = "cleaning";
    } else if (table.status === "BLOCKED") {
      detailLabel = statusLabelOf(t, table.status);
      stateKey = "blocked";
    } else {
      detailLabel = statusLabelOf(t, table.status);
      stateKey = "occupied";
    }

    telemetry.set(table.id, {
      id: table.id,
      code: table.code,
      name: table.name ?? t("floor.common.table", { code: table.code }),
      areaName: table.floorArea?.name ?? t("floor.common.mainArea"),
      statusKey: table.status.toLowerCase().replaceAll("_", "-"),
      statusLabel: stateLabel,
      stateKey,
      tone: stateToneVar[stateKey],
      capacity: table.capacity,
      partySize: meta.partySize || 0,
      elapsedLabel: meta.elapsedLabel,
      billLabel: formatCurrency(meta.billCents),
      detailLabel,
      occupied,
      free: table.status === "AVAILABLE",
      attention:
        table.status === "WAITING_SERVICE" ||
        table.status === "WAITING_PAYMENT" ||
        (occupied && meta.orders === 0 && meta.elapsedMin > 7),
      riskLevel: risk.level,
      riskScore: risk.score,
      heat,
      predictionLabel: prediction?.label ?? null,
      customerName: table.sessions?.[0]?.customer?.name ?? null,
      showTimer: showTimers,
      showCustomer: showCustomerName,
      ai: aiTableIds.has(table.id),
      reserved: showReservationBadges && reservedTableIds.has(table.id),
    });
  }
  return telemetry;
}
