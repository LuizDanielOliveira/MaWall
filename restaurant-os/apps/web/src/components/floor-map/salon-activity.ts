/* -------------------------------------------------------------------------- */
/* Feed "Atividade ao vivo" do salão.                                          */
/* Deriva eventos REAIS observando as transições entre snapshots das mesas     */
/* (query em tempo real): ocupou, pediu, chamou, conta, fechou, limpou.        */
/* Nada é simulado — sem mudança de dados, o feed fica vazio.                  */
/* -------------------------------------------------------------------------- */

import { useEffect, useRef, useState } from "react";
import type { RestaurantTable } from "../../lib/api";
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
  };
}

export function useSalonActivity(
  tables: RestaurantTable[],
): SalonActivityEntry[] {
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
        text,
        amount,
        at: Date.now(),
      });
    };

    for (const table of tables) {
      const before = previous.get(table.id);
      const now = current.get(table.id);
      if (!before || !now) continue;

      const label = table.name ?? `Mesa ${table.code}`;

      if (!before.hasSession && now.hasSession) {
        push(
          table,
          "seat",
          `${label} ocupada · ${now.partySize || table.capacity} pessoa${
            (now.partySize || table.capacity) === 1 ? "" : "s"
          }`,
        );
      }

      if (now.hasSession && now.billCents > before.billCents) {
        push(
          table,
          "order",
          `${label} lançou consumo`,
          `+${formatCurrency(now.billCents - before.billCents)}`,
        );
      }

      if (before.status !== "WAITING_SERVICE" && now.status === "WAITING_SERVICE") {
        push(table, "call", `${label} chamando atendimento`);
      }

      if (before.status !== "WAITING_PAYMENT" && now.status === "WAITING_PAYMENT") {
        push(table, "pay", `${label} pediu a conta`, formatCurrency(now.billCents));
      }

      if (before.hasSession && !now.hasSession && now.status === "DIRTY") {
        push(table, "closed", `${label} fechou a conta`, formatCurrency(before.billCents));
      }

      if (before.status === "DIRTY" && now.status === "AVAILABLE") {
        push(table, "clean", `${label} limpa e liberada`);
      }

      if (now.readyTickets > before.readyTickets) {
        push(table, "ready", `${label} com item pronto para entrega`);
      }
    }

    if (fresh.length > 0) {
      setEntries((currentEntries) =>
        [...fresh, ...currentEntries].slice(0, MAX_ENTRIES),
      );
    }
  }, [tables]);

  return entries;
}

export const salonActivityColor: Record<SalonActivityKind, string> = {
  seat: "var(--ros-table-occupied)",
  order: "var(--ros-table-progress)",
  call: "var(--ros-table-service)",
  pay: "var(--ros-table-payment)",
  closed: "var(--ros-table-payment)",
  clean: "var(--ros-success)",
  ready: "var(--ros-success)",
};
