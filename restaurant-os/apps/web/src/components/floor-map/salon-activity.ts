/* -------------------------------------------------------------------------- */
/* Feed "Atividade ao vivo" do salao.                                          */
/* Deriva eventos REAIS observando as transicoes entre snapshots das mesas     */
/* (query em tempo real): ocupou, pediu, chamou, conta, fechou, limpou.        */
/* Nada e simulado — sem mudanca de dados, o feed fica vazio.                  */
/* -------------------------------------------------------------------------- */

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { RestaurantTable } from "../../lib/api";
import { tableHasReadyToServe } from "../../lib/ready-to-serve.js";
import { formatCurrency } from "../../ui/formatters";

export type SalonActivityKind =
  | "seat"
  | "order"
  | "call"
  | "pay"
  | "closed"
  | "clean"
  | "ready";

export type SalonActivityEntry = {
  id: string;
  kind: SalonActivityKind;
  tableId: string;
  text: string;
  amount: string;
  at: number;
};

type TableSnapshot = {
  status: RestaurantTable["status"];
  hasSession: boolean;
  billCents: number;
  partySize: number;
  readyTickets: number;
  /** A mesa tem prato no passe pela regra unica de `lib/ready-to-serve`. */
  readyToServe: boolean;
};

const MAX_ENTRIES = 7;

function snapshotOf(table: RestaurantTable): TableSnapshot {
  const session = table.sessions?.[0] ?? null;
  const tickets = (session?.orders ?? []).flatMap(
    (order) => order.kitchenTickets ?? [],
  );

  return {
    status: table.status,
    hasSession: Boolean(session),
    billCents: session?.bill?.totalCents ?? 0,
    partySize: session?.partySize ?? 0,
    readyTickets: tickets.filter((ticket) => ticket.status === "READY").length,
    readyToServe: tableHasReadyToServe(table),
  };
}

export function useSalonActivity(
  tables: RestaurantTable[],
): SalonActivityEntry[] {
  const { t } = useTranslation();
  const [entries, setEntries] = useState<SalonActivityEntry[]>([]);
  const previousRef = useRef<Map<string, TableSnapshot> | null>(null);

  useEffect(() => {
    const current = new Map<string, TableSnapshot>();
    for (const table of tables) current.set(table.id, snapshotOf(table));

    const previous = previousRef.current;
    previousRef.current = current;
    if (!previous) return; // primeira carga: sem baseline, sem eventos.

    const fresh: SalonActivityEntry[] = [];
    const push = (
      table: RestaurantTable,
      kind: SalonActivityKind,
      text: string,
      amount = "",
    ) => {
      fresh.push({
        id: `${table.id}-${kind}-${Date.now()}-${fresh.length}`,
        kind,
        tableId: table.id,
        text,
        amount,
        at: Date.now(),
      });
    };

    for (const table of tables) {
      const before = previous.get(table.id);
      const now = current.get(table.id);
      if (!before || !now) continue;

      const label =
        table.name ?? t("floor.common.table", { code: table.code });

      if (!before.hasSession && now.hasSession) {
        push(
          table,
          "seat",
          t("floor.activity.seated", {
            table: label,
            count: now.partySize || table.capacity,
          }),
        );
      }

      if (now.hasSession && now.billCents > before.billCents) {
        push(
          table,
          "order",
          t("floor.activity.ordered", { table: label }),
          `+${formatCurrency(now.billCents - before.billCents)}`,
        );
      }

      if (before.status !== "WAITING_SERVICE" && now.status === "WAITING_SERVICE") {
        push(table, "call", t("floor.activity.calling", { table: label }));
      }

      if (before.status !== "WAITING_PAYMENT" && now.status === "WAITING_PAYMENT") {
        push(
          table,
          "pay",
          t("floor.activity.billRequested", { table: label }),
          formatCurrency(now.billCents),
        );
      }

      if (before.hasSession && !now.hasSession && now.status === "DIRTY") {
        push(
          table,
          "closed",
          t("floor.activity.closed", { table: label }),
          formatCurrency(before.billCents),
        );
      }

      if (before.status === "DIRTY" && now.status === "AVAILABLE") {
        push(table, "clean", t("floor.activity.cleaned", { table: label }));
      }

      /*
       * O no do mapa vira "pronto" pela regra unica (`lib/ready-to-serve`):
       * basta um ITEM pronto, mesmo com o ticket ainda em preparo. O feed
       * contava so tickets inteiros e ficava calado nesse instante, com o no
       * ja em Lima. Agora ele fala quando a mesa passa a ter prato no passe e,
       * como antes, quando mais um ticket fica pronto.
       */
      if (
        (now.readyToServe && !before.readyToServe) ||
        now.readyTickets > before.readyTickets
      ) {
        push(table, "ready", t("floor.activity.itemReady", { table: label }));
      }
    }

    if (fresh.length > 0) {
      setEntries((currentEntries) =>
        [...fresh, ...currentEntries].slice(0, MAX_ENTRIES),
      );
    }
  }, [tables, t]);

  return entries;
}

export const salonActivityColor: Record<SalonActivityKind, string> = {
  seat: "var(--ros-table-occupied)",
  order: "var(--ros-table-progress)",
  call: "var(--ros-table-service)",
  pay: "var(--ros-table-payment)",
  closed: "var(--ros-table-payment)",
  clean: "var(--ros-success)",
  // Prato pronto esperando o garcom: o mesmo Lima do mapa, da maquete e da
  // fila de Mesas. `clean` fica no verde generico de proposito — "limpou" e
  // outro evento, nao "pronto".
  ready: "var(--ros-table-ready)",
};
