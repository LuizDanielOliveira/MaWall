import type { Order } from "../../lib/api";
import { formatElapsed } from "../../ui/formatters";
import type { NextActionClock } from "./orders-next-action";
import { formatOrderTime, type Translator } from "./orders.utils";

/*
 * O RELOGIO DO PEDIDO, num lugar so (Onda 1, 11/11/2026).
 *
 * A linha da fila e o detalhe do pedido leem o MESMO relogio: duas copias da
 * conta de "ha 12 min" ou "pronto ha 02:10" seriam duas leituras do mesmo
 * pedido, o defeito que a casa ja documentou. O modulo puro de proximo passo
 * (`orders-next-action.ts`) diz O QUE contar; aqui vira texto.
 */

/**
 * Quando a comanda ficou pronta: o MAIOR `readyAt` das pracas.
 *
 * Sem nenhuma praca pronta devolve null, e a linha fica sem o "pronto ha" — em
 * vez de carimbar uma hora que ninguem registrou.
 */
export function orderReadyAt(order: Pick<Order, "kitchenTickets">): string | null {
  let latest: number | null = null;
  let iso: string | null = null;
  for (const ticket of order.kitchenTickets ?? []) {
    if (!ticket.readyAt) continue;
    const at = Date.parse(ticket.readyAt);
    if (!Number.isFinite(at)) continue;
    if (latest === null || at > latest) {
      latest = at;
      iso = ticket.readyAt;
    }
  }
  return iso;
}

/**
 * "ha 12 min" ate a primeira hora; depois, horas ("ha 2h08"). "ha 128 min"
 * obrigava o operador a fazer conta no pico.
 */
export function sinceText(
  t: Translator,
  minutes: number,
  kind: "since" | "dispatchedSince",
): string {
  if (minutes < 60) return t(`orders.row.${kind}`, { count: minutes });
  // Chaves LITERAIS: uma varredura de chave nos catalogos precisa enxerga-las.
  const elapsed = formatElapsed(minutes);
  return kind === "since"
    ? t("orders.row.sinceElapsed", { elapsed })
    : t("orders.row.dispatchedSinceElapsed", { elapsed });
}

export function mmss(ms: number) {
  const total = Math.floor(Math.abs(ms) / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export type ClockTone = "plain" | "warning" | "danger";

/** O relogio da linha. O modulo puro diz O QUE contar; aqui vira texto. */
export function clockText(
  t: Translator,
  clock: NextActionClock,
  now: number,
): { text: string; tone: ClockTone } | null {
  if (!clock) return null;
  const at = Date.parse(clock.at);
  if (!Number.isFinite(at)) return null;

  if (clock.kind === "countdown") {
    const left = at - now;
    if (left <= 0) return { text: t("orders.row.overdue"), tone: "danger" };
    return {
      text: mmss(left),
      tone: left < 120_000 ? "warning" : "plain",
    };
  }
  if (clock.kind === "readySince") {
    const waiting = now - at;
    return {
      text: t("orders.row.readySince", { clock: mmss(waiting) }),
      // 10 min esperando saida deixa de ser espera normal.
      tone: waiting >= 600_000 ? "danger" : "plain",
    };
  }
  if (clock.kind === "since") {
    return {
      text: sinceText(t, Math.max(0, Math.floor((now - at) / 60_000)), "since"),
      tone: "plain",
    };
  }
  if (clock.kind === "dispatchedSince") {
    return {
      text: sinceText(
        t,
        Math.max(0, Math.floor((now - at) / 60_000)),
        "dispatchedSince",
      ),
      tone: "plain",
    };
  }
  return {
    text: t("orders.row.opensAt", { time: formatOrderTime(clock.at) }),
    tone: "plain",
  };
}
