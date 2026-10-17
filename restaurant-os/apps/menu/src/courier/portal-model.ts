/**
 * O QUE AS TELAS DO PORTAL v2 DERIVAM DA VIEW (Claude Design, 30/09/2026).
 *
 * O desenho novo organiza a aba Agora em FASES — sem entregas, saida nova,
 * em rota, retorno e espera da loja — e a porta em PASSOS (codigo, pagamento,
 * entrega). Nada disso e estado do servidor: e leitura da view que ja chega,
 * mais duas escolhas locais do entregador (a saida conferida e o pagamento
 * confirmado na porta). Modulo puro, como `model.ts`: provavel sem DOM.
 *
 * NADA AQUI INVENTA NUMERO. O prototipo mostrava distancia e horario de
 * chegada por parada; a view nao tem esses campos, entao a tela nao os
 * desenha. O troco e a maquininha da saida sao somas do que cada parada ja
 * diz (`changeForCents`, a forma combinada).
 */

import type { CourierRunView, CourierStop } from "./api.ts";
import {
  agreedNote,
  doorDue,
  formatMoney,
  isReported,
  stopStates,
  type StopState,
} from "./model.ts";
import { ct } from "./strings.ts";

export type AgoraPhase = "idle" | "dispatch" | "route" | "return" | "waiting";

const live = (view: CourierRunView) =>
  view.run.stops.filter((stop) => stop.status !== "CANCELLED");

/**
 * A CHAVE DA SAIDA que o "Conferi tudo, vou sair" carimba no aparelho: a
 * corrida quando a API a identifica, senao as paradas na ordem. Nunca dado de
 * cliente — so identificadores.
 */
export function departureKey(view: CourierRunView): string | null {
  const stops = live(view);
  if (!stops.length) return null;
  return view.run.id ?? stops.map((stop) => stop.deliveryId).join("|");
}

/** A loja ja despachou TODAS as paradas da saida (nenhuma so atribuida). */
export function dispatchedByStore(view: CourierRunView): boolean {
  return live(view).every((stop) => stop.status !== "ASSIGNED");
}

/** Algum toque dele ja chegou ao servidor nesta saida (chegada, relato, ocorrencia). */
export function hasProgress(view: CourierRunView): boolean {
  return live(view).some(
    (stop) =>
      stop.arrivedAt !== null ||
      isReported(stop) ||
      (stop.incidents?.length ?? 0) > 0,
  );
}

/**
 * A FASE DA ABA AGORA.
 *
 *   waiting .. ele avisou que voltou e a loja ainda nao recolheu;
 *   return ... todas relatadas e o servidor libera o "Voltei";
 *   dispatch . saida nova: as paradas ainda so atribuidas (a loja despacha)
 *              ou despachadas sem nenhum toque e sem a conferencia local;
 *   route .... o resto com paradas;
 *   idle ..... nenhuma parada (ou a corrida ja recolhida).
 */
export function agoraPhase(
  view: CourierRunView,
  departed: readonly string[],
): AgoraPhase {
  const run = view.run;
  const stops = live(view);
  if (run.courierReportedReturnAt && !run.returnedAt) return "waiting";
  if (!stops.length || run.returnedAt) return "idle";
  if (run.canReturn) return "return";
  if (!stops.some((stop) => !isReported(stop))) return "route";
  if (!dispatchedByStore(view)) return "dispatch";
  const key = departureKey(view);
  return !hasProgress(view) && key !== null && !departed.includes(key)
    ? "dispatch"
    : "route";
}

/**
 * O VALOR A RECEBER NA PORTA: a porta v2 (`doorDue`) e, numa API anterior
 * sem estado de pagamento, o total que ela manda so quando ha o que cobrar.
 */
export function dueOf(stop: CourierStop): number | null {
  const payment = stop.payment;
  if (!payment) return null;
  if (payment.state) return doorDue(stop);
  return payment.totalCents;
}

const CASH = new Set(["CASH", "CASH_ON_DELIVERY"]);
const CARD = new Set(["CARD", "CARD_ON_DELIVERY"]);
const PIX = new Set(["PIX", "PIX_ON_DELIVERY"]);
const VOUCHER = new Set(["VOUCHER", "VOUCHER_ON_DELIVERY"]);
const PREPAID = new Set(["PAID_ONLINE", "ONLINE", "PREPAID"]);

export type PayKind = "none" | "cash" | "card" | "pix" | "voucher" | "unknown";

export function payKind(stop: CourierStop): PayKind {
  if (dueOf(stop) === null) return "none";
  const method = stop.payment?.method ?? "";
  if (CASH.has(method)) return "cash";
  if (CARD.has(method)) return "card";
  if (PIX.has(method)) return "pix";
  if (VOUCHER.has(method)) return "voucher";
  return "unknown";
}

/** O tom da linha de pagamento: verde (nada a cobrar), ambar (dinheiro), azul (maquina). */
export type PayTone = "ok" | "cash" | "card" | "warn";

export type PayView = Readonly<{
  tone: PayTone;
  /** "Dinheiro · R$ 84,90" — a linha do cartao e do detalhe. */
  label: string;
  /** "dinheiro R$ 84,90" — a meta das linhas compactas. */
  short: string;
  due: number | null;
  /** O troco combinado (nota maior que a conta), quando ha. */
  note: number | null;
}>;

export function payView(stop: CourierStop): PayView {
  const due = dueOf(stop);
  const payment = stop.payment;
  if (due === null) {
    const state = payment?.state ?? null;
    const label = !payment
      ? ct.pay2.unknownState
      : state && state !== "DUE" && state !== "PAID"
        ? (ct.stop.door[state as keyof typeof ct.stop.door] ??
          ct.stop.door.UNKNOWN)
        : PREPAID.has(payment.method)
          ? ct.pay2.online
          : payment.method === "COURTESY"
            ? ct.stop.door.COURTESY
            : ct.stop.paid;
    return {
      tone: state === "ONLINE_PENDING" ? "warn" : "ok",
      label,
      short: label.toLowerCase(),
      due: null,
      note: null,
    };
  }
  const kind = payKind(stop);
  const money = formatMoney(due);
  const name =
    kind === "cash"
      ? ct.pay2.cash
      : kind === "card"
        ? ct.pay2.card
        : kind === "pix"
          ? ct.pay2.pix
          : kind === "voucher"
            ? ct.pay2.voucher
            : payment?.state === "ONLINE_PENDING"
              ? ct.stop.door.ONLINE_PENDING
              : ct.stop.door.UNKNOWN;
  const note = kind === "cash" ? noteOf(stop, due) : null;
  return {
    tone: kind === "cash" ? "cash" : kind === "unknown" ? "warn" : "card",
    label: `${name} · ${money}`,
    short: `${(kind === "card" ? ct.pay2.cardShort : name).toLowerCase()} ${money}`,
    due,
    note,
  };
}

function noteOf(stop: CourierStop, due: number): number | null {
  const agreed = stop.payment?.state ? agreedNote(stop) : null;
  const legacy = stop.payment?.changeForCents ?? null;
  const note = agreed ?? legacy;
  return note !== null && note > due ? note : null;
}

/**
 * O QUE LEVAR NA SAIDA: o troco somado das paradas em dinheiro com nota
 * combinada e quantas pedem a maquininha. So paradas ainda abertas.
 */
export function carryFor(view: CourierRunView): Readonly<{
  changeCents: number;
  machines: number;
  collect: number;
}> {
  let changeCents = 0;
  let machines = 0;
  let collect = 0;
  for (const stop of live(view)) {
    if (isReported(stop)) continue;
    const pay = payView(stop);
    if (pay.due === null) continue;
    collect++;
    if (pay.note !== null && pay.due !== null)
      changeCents += pay.note - pay.due;
    if (payKind(stop) === "card") machines++;
  }
  return { changeCents, machines, collect };
}

/**
 * O ENDERECO EM DUAS LINHAS: a rua com o numero no titulo e o complemento
 * embaixo, como no desenho. O servidor manda uma linha livre; so se separa o
 * que tem separador claro (" · ", ou ", 312 - apto 42"). Sem separador, a
 * linha inteira e o titulo — nunca se corta texto do cliente.
 */
export function splitAddress(
  line: string,
): Readonly<{ street: string; detail: string | null }> {
  const text = line.trim();
  const dot = text.indexOf(" · ");
  if (dot > 0) {
    const detail = text.slice(dot + 3).trim();
    return { street: text.slice(0, dot).trim(), detail: detail || null };
  }
  const match = /^(.+?,\s*\d+[A-Za-z]?)\s*(?:[,–—]|\s-)\s*(.+)$/u.exec(text);
  if (match) return { street: match[1]!.trim(), detail: match[2]!.trim() };
  return { street: text, detail: null };
}

const SMALL_WORDS = new Set(["da", "de", "do", "das", "dos", "e", "a", "o"]);

/**
 * AS INICIAIS DO SELO: "BarDoMustache" vira BM, "Cantina da Vila" vira CV.
 * Palavras curtas de ligacao e simbolos ficam de fora.
 */
export function initials(name: string): string {
  const words = name
    .split(/[\s·|/-]+/u)
    .filter((word) => /[\p{L}\p{N}]/u.test(word))
    .filter((word) => !SMALL_WORDS.has(word.toLowerCase()));
  if (!words.length) return "";
  if (words.length === 1) {
    const word = words[0]!;
    // "BarDoMustache" vira BM: a primeira letra e a ULTIMA maiuscula, que e
    // a palavra que da nome a casa (o desenho usa exatamente esse selo).
    const upper = [...word.slice(1)]
      .reverse()
      .find((char) => /\p{Lu}/u.test(char));
    return (word[0]! + (upper ?? "")).toUpperCase();
  }
  return (words[0]![0]! + words[1]![0]!).toUpperCase();
}

/**
 * O primeiro nome, para "Entregue o pedido para Rafael". Tratamento nao e
 * nome: "Dona Cleusa" fica inteiro, nunca "para Dona".
 */
const HONORIFICS = new Set([
  "dona",
  "seu",
  "sr",
  "sr.",
  "sra",
  "sra.",
  "dr",
  "dr.",
  "dra",
  "dra.",
]);

export function firstName(name: string): string {
  const words = name.trim().split(/\s+/u);
  const first = words[0] ?? name;
  return HONORIFICS.has(first.toLowerCase()) && words[1]
    ? `${first} ${words[1]}`
    : first;
}

export type DoorStep = "code" | "pay" | "final";

/**
 * OS PASSOS DA PORTA desta parada, na ordem: o codigo quando ela pede (ou
 * pediu e ele ja conferiu nesta tentativa), o pagamento quando ha o que
 * receber, e a entrega.
 */
export function doorSteps(
  stop: CourierStop,
  codeChecked: boolean,
): readonly DoorStep[] {
  return [
    ...(stop.requiresCode || codeChecked ? (["code"] as const) : []),
    ...(dueOf(stop) !== null ? (["pay"] as const) : []),
    "final",
  ];
}

/** O passo em que ele esta: o servidor manda no codigo; ele, no pagamento. */
export function doorStep(stop: CourierStop, payConfirmed: boolean): DoorStep {
  if (stop.requiresCode) return "code";
  if (dueOf(stop) !== null && !payConfirmed) return "pay";
  return "final";
}

/** A parada ativa da rota (a primeira aberta), com o indice dela. */
export function activeStop(
  view: CourierRunView,
): Readonly<{ stop: CourierStop; index: number; state: StopState }> | null {
  const states = stopStates(view.run.stops);
  const index = states.findIndex(
    (state) => state === "active" || state === "arrived",
  );
  const stop = index === -1 ? null : view.run.stops[index];
  return stop ? { stop, index, state: states[index]! } : null;
}

/**
 * O DIA COMO O DESENHO ESCREVE: "Hoje · 18 set", "16 set". Pelo fuso da
 * filial quando a view o declara (`options`), e pelo relogio do servidor —
 * nunca o do aparelho — para dizer o que e "hoje".
 */
export function dayTitle(
  ms: number,
  serverMs: number,
  options: Readonly<{ timeZone?: string }> = {},
): string {
  if (!Number.isFinite(ms)) return "";
  const zone = options.timeZone ? { timeZone: options.timeZone } : {};
  const label = new Intl.DateTimeFormat("pt-BR", {
    day: "numeric",
    month: "short",
    ...zone,
  })
    .format(ms)
    .replace(/\./g, "")
    .replace(/ de /g, " ");
  const key = (value: number) =>
    new Intl.DateTimeFormat("en-CA", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      ...zone,
    }).format(value);
  return Number.isFinite(serverMs) && key(ms) === key(serverMs)
    ? ct.runs2.todayDay(label)
    : label;
}

/** Itens contados: "4 itens", "1 item". */
export function itemsCount(stop: Pick<CourierStop, "items">): string {
  const total = stop.items.reduce((sum, item) => sum + item.quantity, 0);
  return total === 1 ? ct.route.oneItem : ct.route.items(total);
}

/** "2× Marmita P, 1× Guaraná 2 L". */
export function itemsText(stop: Pick<CourierStop, "items">): string {
  return stop.items.map((item) => `${item.quantity}× ${item.name}`).join(", ");
}
