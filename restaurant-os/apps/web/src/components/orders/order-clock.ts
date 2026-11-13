import type { Order } from "../../lib/api";
import { formatElapsed } from "../../ui/formatters";
import {
  atLeastTone,
  delayToneOf,
  type NextActionClock,
  type OrderNextAction,
  type OrderNextActionInput,
} from "./orders-next-action";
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
 * Quando o pedido foi concluido: o MAIOR `deliveredAt` das comandas (a hora
 * em que a ultima praca entregou), o mesmo carimbo que o caminho do pedido
 * usa no passo "Entregue". A lista ja traz as comandas inteiras.
 *
 * PEDIDO SEM PRODUCAO (nenhuma comanda): ele nasce concluido no envio, e a
 * hora e o `sentAt`. Com comanda ainda nao entregue, ou sem `sentAt`, devolve
 * null, e a linha diz so "Concluido" -- nunca `updatedAt` (que muda com
 * qualquer edicao) nem uma hora inventada.
 */
export function orderDoneAt(
  order: Pick<Order, "kitchenTickets" | "sentAt">,
): string | null {
  if ((order.kitchenTickets ?? []).length === 0) return order.sentAt ?? null;
  let latest: number | null = null;
  let iso: string | null = null;
  for (const ticket of order.kitchenTickets ?? []) {
    if (!ticket.deliveredAt) continue;
    const at = Date.parse(ticket.deliveredAt);
    if (!Number.isFinite(at)) continue;
    if (latest === null || at > latest) {
      latest = at;
      iso = ticket.deliveredAt;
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

/**
 * O TOM DO RELOGIO, num lugar so: a linha (`clockText`), o numero grande
 * (`clockParts`) e o tom da situacao (`leadToneOf`) leem daqui.
 */
export function clockTone(clock: NextActionClock, now: number): ClockTone {
  if (!clock) return "plain";
  const at = Date.parse(clock.at);
  if (!Number.isFinite(at)) return "plain";
  if (clock.kind === "countdown") {
    const left = at - now;
    if (left <= 0) return "danger";
    return left < 120_000 ? "warning" : "plain";
  }
  // 10 min esperando saida deixa de ser espera normal.
  if (clock.kind === "readySince") return now - at >= 600_000 ? "danger" : "plain";
  return "plain";
}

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
    if (left <= 0) return { text: t("orders.row.overdue"), tone: clockTone(clock, now) };
    return {
      text: mmss(left),
      tone: clockTone(clock, now),
    };
  }
  if (clock.kind === "readySince") {
    const waiting = now - at;
    return {
      text: t("orders.row.readySince", { clock: mmss(waiting) }),
      tone: clockTone(clock, now),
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

/**
 * O MESMO relogio em partes, para o numero grande do detalhe: o rotulo vai
 * em cima (chave de i18n) e o valor sozinho embaixo ("06:40", "12 min",
 * "20:30"). O tom e o mesmo da linha da fila.
 */
export type ClockParts = {
  eyebrowKey: string;
  value: string;
  tone: ClockTone;
};

export function clockParts(
  t: Translator,
  clock: NextActionClock,
  now: number,
): ClockParts | null {
  if (!clock) return null;
  const at = Date.parse(clock.at);
  if (!Number.isFinite(at)) return null;

  if (clock.kind === "countdown") {
    const left = at - now;
    if (left <= 0) {
      return {
        eyebrowKey: "orders.detail.lead.acceptIn",
        value: t("orders.row.overdue"),
        tone: clockTone(clock, now),
      };
    }
    return {
      eyebrowKey: "orders.detail.lead.acceptIn",
      value: mmss(left),
      tone: clockTone(clock, now),
    };
  }
  if (clock.kind === "readySince") {
    const waiting = now - at;
    return {
      eyebrowKey: "orders.detail.lead.readySince",
      value: mmss(waiting),
      tone: clockTone(clock, now),
    };
  }
  if (clock.kind === "since" || clock.kind === "dispatchedSince") {
    const minutes = Math.max(0, Math.floor((now - at) / 60_000));
    return {
      eyebrowKey:
        clock.kind === "since"
          ? "orders.detail.lead.inKitchenSince"
          : "orders.detail.lead.dispatchedSince",
      value:
        minutes < 60
          ? t("orders.detail.lead.minutes", { count: minutes })
          : formatElapsed(minutes),
      tone: "plain",
    };
  }
  return {
    eyebrowKey: "orders.detail.lead.opensAt",
    value: formatOrderTime(clock.at),
    tone: "plain",
  };
}

/**
 * O NUMERO GRANDE DO DETALHE: o relogio so aparece quando o proximo passo e
 * DONO dele. O prazo regressivo e o do aceite; a disputa e o cancelamento do
 * cliente trazem o proprio prazo na propria secao, e uma disputa ja respondida
 * (ou vencida) continua com `expiresAt` — sem esta guarda o prazo dela saia
 * sob "Aceite em" num pedido aceito. Sem rotulo certo, sem numero grande.
 */
export function leadClockParts(
  t: Translator,
  action: Pick<OrderNextAction, "kind" | "clock">,
  now: number,
): ClockParts | null {
  if (action.clock?.kind === "countdown" && action.kind !== "accept") {
    return null;
  }
  return clockParts(t, action.clock, now);
}

/**
 * O RELOGIO DA SITUACAO QUE FALA SEM RELOGIO NA LINHA (Onda 2, 3a). Na fila,
 * "Sem corrida" e "Falta despachar" tomam o lugar do relogio (a tabela os
 * entrega sem relogio); no numero grande do detalhe o tempo continua: "Na
 * cozinha ha" e "Pronto ha". Sem a hora, sem relogio.
 */
export function situationClockOf(
  action: Pick<OrderNextAction, "kind" | "clock">,
  input: Pick<OrderNextActionInput, "order" | "arrivedAt" | "readyAt">,
): NextActionClock {
  if (action.kind === "noRun" && input.arrivedAt) {
    return { kind: "since", at: input.arrivedAt };
  }
  if (
    action.kind === "awaitDispatch" &&
    input.order.origin === "PUBLIC_LINK" &&
    input.order.channel === "DELIVERY" &&
    !action.clock &&
    input.readyAt
  ) {
    return { kind: "readySince", at: input.readyAt };
  }
  return null;
}

/**
 * O TOM DO PROXIMO PASSO, O MESMO NA LINHA E NO NUMERO GRANDE: o do relogio
 * (o da situacao, quando ela fala sem relogio na linha) subido pelo atraso
 * (`delayToneOf`). "Falta despachar" pronto ha 10 min ou mais e perigo nos
 * dois lugares; antes a linha dizia alerta e o detalhe, perigo.
 */
export function leadToneOf(
  action: Pick<OrderNextAction, "kind" | "clock">,
  input: OrderNextActionInput,
  now: number,
): ClockTone {
  return atLeastTone(
    clockTone(situationClockOf(action, input) ?? action.clock, now),
    delayToneOf(input),
  );
}
