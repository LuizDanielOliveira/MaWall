/**
 * O que a tela DERIVA da view — e nada que ela invente.
 *
 * Modulo puro, sem DOM: cada regra aqui e provavel em `node --test`. A view
 * do servidor e a unica fonte; este arquivo so responde perguntas como "qual e
 * a parada ativa?", "quanto passou do previsto?" e "como escrever 31,4 km?".
 *
 * O RELOGIO E O DO SERVIDOR. `serverNow` vem em toda resposta, e a pagina
 * conta o tempo decorrido desde a chegada dela com `performance.now()` — nunca
 * com o relogio do celular, que pode estar errado em minutos. `returnLate`
 * ja vem decidido do servidor; a conta local so escreve "Passou N min".
 */

import type {
  CourierDeclaredMethod,
  CourierDeliveredDeclaration,
  CourierHistoryEntry,
  CourierPay,
  CourierRunView,
  CourierStop,
  CourierStopPayment,
  CourierTotals,
  DoorDeclaration,
} from "./api.ts";
import {
  ct,
  legacyHeaderText,
  legacyPaymentText,
  legacyPayKicker,
} from "./strings.ts";

export type StopState =
  | "reported"
  | "arrived"
  | "active"
  | "next"
  | "closed"
  | "returning";

export type Period = "today" | "days7" | "days30";

export const PERIODS: readonly Period[] = ["today", "days7", "days30"];

/** Estados em que a entrega ainda esta ABERTA para o entregador. */
const OPEN_STATUS = new Set(["DISPATCHED", "ASSIGNED"]);

/**
 * Estados que ainda contam como ROTA — abertos mais o relatado.
 *
 * Existe desde 19/09/2026, quando o toque do motoboy passou a gravar
 * `DELIVERED`: a partir dali `OPEN_STATUS` deixou de responder "ainda esta na
 * rota?", porque toda parada relatada sai dele. Sem esta segunda lista,
 * `awaiting` ficaria estruturalmente em ZERO e a segunda metade do pill do
 * cabecalho — "2 a entregar · 1 aguardando o restaurante" — viraria codigo
 * morto, contradizendo o docblock de `routeStops` logo abaixo.
 *
 * Incluir `DELIVERED` aqui e seguro porque o servidor so manda em `run.stops`
 * o `DELIVERED` com `returnedAt` nulo: se chegou na lista, ainda esta na rota.
 */
const ON_ROUTE_STATUS = new Set(["DISPATCHED", "ASSIGNED", "DELIVERED"]);

export function isReported(stop: CourierStop): boolean {
  return (
    stop.courierReportedDeliveredAt !== null || stop.status === "DELIVERED"
  );
}

export function isOpen(stop: CourierStop): boolean {
  return !isReported(stop) && OPEN_STATUS.has(stop.status);
}

/**
 * O estado de cada parada, na ordem em que o servidor as mandou.
 *
 * A ativa e a PRIMEIRA aberta: quem ja chegou na porta continua sendo a ativa
 * (com o carimbo), a seguinte e "proxima". Relatada colapsa. Um status que a
 * tela nao conhece (cancelada, por exemplo) fica "encerrada" — sem botao,
 * sem endereco. A parada cuja tentativa a loja encerrou (4.5) volta com a
 * mercadoria: nem ativa nem proxima.
 */
export function stopStates(stops: readonly CourierStop[]): StopState[] {
  let activeFound = false;
  return stops.map((stop) => {
    if (isReported(stop)) return "reported";
    if (!OPEN_STATUS.has(stop.status)) return "closed";
    if (stop.returningGoods) return "returning";
    if (activeFound) return "next";
    activeFound = true;
    return stop.arrivedAt !== null ? "arrived" : "active";
  });
}

/**
 * As paradas da ROTA ATUAL: tudo o que o servidor ainda tem como despachado,
 * relatado ou nao — e o `remaining` de `courier-run.ts`. Uma parada relatada
 * continua na conta ate o restaurante confirmar: a regra de dominio e essa, e
 * ela nao muda.
 *
 * O QUE MUDOU E A EXIBICAO. Um numero so — "3 paradas" — ficava identico antes
 * do "Cheguei", depois do "Cheguei" e depois do "Entreguei", porque relato nao
 * mexe no status: o elemento mais alto e mais legivel da tela ficava imovel a
 * rota inteira. `routeCounts` separa o total nas duas metades que de fato se
 * movem, e o pill diz as duas (`legacyHeaderText.onRoute`).
 *
 * A PARADA CUJA COMIDA VOLTA (4.5, `returningGoods`) nao e "a entregar" —
 * o `remaining` do servidor tambem a tira — nem entregue.
 */
export function routeStops(view: CourierRunView): number {
  return view.run.stops.filter((stop) => ON_ROUTE_STATUS.has(stop.status))
    .length;
}

export type RouteCounts = Readonly<{
  /** Tudo o que ainda esta na rota — o mesmo numero de `routeStops`. */
  total: number;
  /** Aberta e sem relato: o que ainda falta o motoboy tocar. */
  toDeliver: number;
  /** Relatada e ainda na rota: a baixa e do restaurante, nao dele. */
  awaiting: number;
}>;

export function routeCounts(view: CourierRunView): RouteCounts {
  const onRoute = view.run.stops.filter((stop) =>
    ON_ROUTE_STATUS.has(stop.status),
  );
  const awaiting = onRoute.filter(isReported).length;
  return {
    total: onRoute.length,
    toDeliver: onRoute.filter(
      (stop) => !isReported(stop) && !stop.returningGoods,
    ).length,
    awaiting,
  };
}

export type HeaderPill = Readonly<{
  tone: "neutral" | "ok" | "late";
  text: string;
}>;

export function headerPill(view: CourierRunView): HeaderPill {
  if (view.run.courierReportedReturnAt && !view.run.returnedAt)
    return { tone: "neutral", text: legacyHeaderText.returnReported };
  if (view.run.returnLate)
    return { tone: "late", text: legacyHeaderText.returnLate };
  if (view.run.canReturn)
    return { tone: "neutral", text: legacyHeaderText.returning };
  const status = view.courier.status;
  if (status === "ON_ROUTE") {
    const counts = routeCounts(view);
    return {
      tone: "neutral",
      text: legacyHeaderText.onRoute(counts.toDeliver, counts.awaiting),
    };
  }
  if (status === "AVAILABLE")
    return { tone: "ok", text: legacyHeaderText.available };
  if (status === "OFFLINE")
    return { tone: "neutral", text: legacyHeaderText.offline };
  return { tone: "neutral", text: status };
}

/**
 * O relogio do servidor, andando desde a chegada da resposta.
 *
 * `receivedAt` e `performance.now()` no instante em que a view chegou; `nowPerf`
 * e o `performance.now()` de agora. A diferenca e o tempo que a resposta
 * envelheceu — monotonico, imune ao relogio do aparelho.
 */
export function serverNowMs(
  view: Pick<CourierRunView, "serverNow">,
  receivedAt: number,
  nowPerf: number,
): number {
  const base = Date.parse(view.serverNow);
  if (!Number.isFinite(base)) return Number.NaN;
  return base + Math.max(0, nowPerf - receivedAt);
}

/** Minutos alem do previsto. Zero quando o servidor nao declarou atraso. */
export function lateMinutes(view: CourierRunView, serverMs: number): number {
  if (!view.run.returnLate || !view.run.returnDueAt) return 0;
  const due = Date.parse(view.run.returnDueAt);
  if (!Number.isFinite(due) || !Number.isFinite(serverMs)) return 0;
  return Math.max(0, Math.floor((serverMs - due) / 60_000));
}

/**
 * "9 min da ultima parada (Pinheiros) ate a loja": a distancia entre o relato
 * da ultima parada e a volta prevista, que e exatamente como o servidor grava
 * `returnDueAt`. `null` quando nao ha como derivar sem inventar.
 */
export function returnLegend(
  view: CourierRunView,
): Readonly<{ minutes: number; neighborhood: string | null }> | null {
  if (!view.run.returnDueAt) return null;
  const due = Date.parse(view.run.returnDueAt);
  if (!Number.isFinite(due)) return null;
  const reported = view.run.stops
    .map((stop) => ({
      at: Date.parse(stop.courierReportedDeliveredAt ?? stop.deliveredAt ?? ""),
      neighborhood: stop.neighborhood,
    }))
    .filter((entry) => Number.isFinite(entry.at))
    .sort((left, right) => right.at - left.at)[0];
  if (!reported) return null;
  const minutes = Math.round((due - reported.at) / 60_000);
  if (minutes < 0) return null;
  return { minutes, neighborhood: reported.neighborhood };
}

/* ── Formatação ──────────────────────────────────────────────────────────── */

export type FormatOptions = Readonly<{ timeZone?: string }>;

/** Fusos ja conferidos — `Intl` lanca em nome desconhecido, e so uma vez basta. */
const usableZones = new Map<string, boolean>();

function usableZone(zone: string): boolean {
  const known = usableZones.get(zone);
  if (known !== undefined) return known;
  let usable = false;
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: zone });
    usable = true;
  } catch {
    usable = false;
  }
  usableZones.set(zone, usable);
  return usable;
}

/**
 * A REGUA DO DIA — o fuso da FILIAL quando a view o traz, o do aparelho quando
 * nao traz.
 *
 * O servidor fecha "hoje" no dia civil da filial (`resolveBranchDateRange`),
 * e e esse total que aparece em cima da lista. Ler a lista pelo fuso do
 * APARELHO fazia a tela se contradizer sozinha para quem trabalha na virada da
 * meia-noite ou com o celular noutro fuso. Um nome de fuso que este navegador
 * nao conhece cai no plano B em vez de derrubar a pagina.
 */
export function timeZoneFor(
  view: Pick<CourierRunView, "branch">,
  deviceZone?: string,
): string | undefined {
  const declared = view.branch.timezone;
  if (declared && usableZone(declared)) return declared;
  return deviceZone;
}

export function formatTime(
  iso: string | null,
  options: FormatOptions = {},
): string {
  if (!iso) return "";
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return "";
  return new Intl.DateTimeFormat("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    ...(options.timeZone ? { timeZone: options.timeZone } : {}),
  }).format(at);
}

export function formatKm(km: number): string {
  return `${new Intl.NumberFormat("pt-BR", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(km)} km`;
}

export function formatMoney(cents: number): string {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(cents / 100);
}

/** Segundos inteiros, nunca negativos, para "ha 12 s". */
export function secondsSince(fromPerf: number, nowPerf: number): number {
  return Math.max(0, Math.floor((nowPerf - fromPerf) / 1000));
}

/* ── Hoje / Período ──────────────────────────────────────────────────────── */

export function totalsFor(view: CourierRunView, period: Period): CourierTotals {
  if (period === "days7") return view.period.days7;
  if (period === "days30") return view.period.days30;
  return view.today;
}

/**
 * O QUE O HEROI DE "SEU PAGAMENTO" MOSTRA — e, antes disso, SE ele mostra
 * dinheiro.
 *
 * O heroi imprimia `formatMoney(pay.cents)` sem condicional nenhuma. Com o
 * modelo de pagamento nao definido — o estado PADRAO de todo entregador
 * recem-cadastrado — o servidor nunca mandou centavos: mandou "nao sei
 * calcular, e o motivo e este". A tela lia o campo mesmo assim e escrevia
 * "R$ 0,00" em 2,5rem, que e a primeira coisa que o motoboy ve ao abrir a aba.
 *
 * Tres linhas abaixo, a lista de entregas ja fazia o certo: escolhia entre a
 * frase "sem valor" e o valor formatado. Esta funcao e o heroi aprendendo com
 * a propria lista dele.
 *
 * `kind: "reason"` e a garantia que viaja ate o HTML (`data-pay`): naquele
 * estado nao ha centavos no tipo, nao ha `formatMoney` na saida, e um teste
 * de fiacao le exatamente isso no HTML renderizado.
 */
export type PayBlock = Readonly<{
  kicker: string;
  /** `money` imprime moeda; `reason` imprime frase, e NUNCA moeda. */
  kind: "money" | "reason";
  hero: string;
  legend: string;
}>;

export function payBlock(pay: CourierPay): PayBlock {
  return {
    ...paySummary(pay),
    kicker: legacyPayKicker(
      ct.today.payModel(pay.model),
      pay.estado === "parcial",
    ),
  };
}

/** A tela atual apresenta seu proprio titulo junto do valor/legenda. */
export function paySummary(pay: CourierPay): Omit<PayBlock, "kicker"> {
  if (pay.estado === "nada") {
    return {
      kind: "reason",
      hero: ct.today.payNone,
      legend: ct.today.payNoneLegend(pay.pendentes),
    };
  }
  if (pay.estado === "parcial") {
    // `centsCalculados` NAO e o total do periodo, e o kicker diz isso junto do
    // numero — apresentar parcial como fechado e o mesmo defeito em escala.
    return {
      kind: "money",
      hero: formatMoney(pay.centsCalculados),
      legend: ct.today.payLegend(pay.calculadas, pay.pendentes),
    };
  }
  // `completo` e o unico estado com total do periodo. Periodo sem entrega
  // nenhuma cai aqui com zero — e esse zero e verdade, entao ele se imprime.
  return {
    kind: "money",
    hero: formatMoney(pay.cents),
    legend:
      pay.calculadas === 0
        ? ct.today.empty
        : ct.today.payLegend(pay.calculadas, 0),
  };
}

/**
 * O CARIMBO DE UMA LINHA DO HISTORICO, em milissegundos — ou `NaN`.
 *
 * `deliveredAt` primeiro, porque e por ele que o SERVIDOR conta o total que
 * aparece em cima desta lista: uma entrega despachada 23:52 e baixada 00:07 e
 * do dia da BAIXA nas duas contas, e nao mais uma no total e outra na lista.
 * Sem baixa (nada a contar ainda), a saida responde. `dispatchedAt` e nulavel
 * no servidor, e `Intl` lanca em `NaN`: sem este guarda, uma unica linha sem
 * hora de saida derrubava a aba "Hoje" inteira.
 */
function entryMs(entry: CourierHistoryEntry): number {
  return Date.parse(entry.deliveredAt ?? entry.dispatchedAt ?? "");
}

function dayKey(ms: number, options: FormatOptions): string {
  return new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    ...(options.timeZone ? { timeZone: options.timeZone } : {}),
  }).format(ms);
}

/**
 * O recorte do historico por periodo, medido a partir do relogio do servidor e
 * pelo MESMO carimbo do total (`deliveredAt ?? dispatchedAt`).
 *
 * "Hoje" e o dia civil do fuso que `options` trouxer — o da FILIAL quando a
 * view o declara (`timeZoneFor`), o do aparelho quando nao. 7 e 30 dias sao
 * janelas moveis contadas em horas, como no servidor.
 */
export function historyFor(
  view: CourierRunView,
  period: Period,
  serverMs: number,
  options: FormatOptions = {},
): CourierHistoryEntry[] {
  const entries = [...view.history].sort((left, right) => {
    const l = entryMs(left);
    const r = entryMs(right);
    // Linha sem carimbo legivel vai para o fim, nunca para o topo.
    if (!Number.isFinite(l)) return Number.isFinite(r) ? 1 : 0;
    if (!Number.isFinite(r)) return -1;
    return r - l;
  });
  if (!Number.isFinite(serverMs)) return entries;
  if (period === "today") {
    const today = dayKey(serverMs, options);
    return entries.filter((entry) => {
      const at = entryMs(entry);
      return Number.isFinite(at) && dayKey(at, options) === today;
    });
  }
  const windowMs = (period === "days7" ? 7 : 30) * 24 * 60 * 60 * 1000;
  return entries.filter((entry) => {
    const at = entryMs(entry);
    return Number.isFinite(at) && at >= serverMs - windowMs && at <= serverMs;
  });
}

/**
 * "hoje" ou "ter 16": o dia da entrega, so quando o periodo cruza dias — pelo
 * mesmo carimbo que decidiu o recorte, para rotulo e balde nunca discordarem.
 */
export function historyDayLabel(
  entry: CourierHistoryEntry,
  serverMs: number,
  options: FormatOptions = {},
): string {
  const at = entryMs(entry);
  if (!Number.isFinite(at)) return "";
  if (dayKey(at, options) === dayKey(serverMs, options))
    return ct.today.dayToday;
  return new Intl.DateTimeFormat("pt-BR", {
    weekday: "short",
    day: "numeric",
    ...(options.timeZone ? { timeZone: options.timeZone } : {}),
  })
    .format(at)
    .replace(/\.,?/g, "")
    .replace(/,/g, "");
}

/** "12 a 18 de setembro" — a janela dos ultimos N dias, no relogio do servidor. */
export function periodRangeLabel(
  period: Period,
  serverMs: number,
  options: FormatOptions = {},
): string {
  if (period === "today" || !Number.isFinite(serverMs)) return "";
  const days = period === "days7" ? 7 : 30;
  const start = serverMs - (days - 1) * 24 * 60 * 60 * 1000;
  const zone = options.timeZone ? { timeZone: options.timeZone } : {};
  const day = new Intl.DateTimeFormat("pt-BR", { day: "numeric", ...zone });
  const month = new Intl.DateTimeFormat("pt-BR", { month: "long", ...zone });
  const startMonth = month.format(start);
  const endMonth = month.format(serverMs);
  if (startMonth === endMonth) {
    return `${day.format(start)} a ${day.format(serverMs)} de ${endMonth}`;
  }
  return `${day.format(start)} de ${startMonth} a ${day.format(serverMs)} de ${endMonth}`;
}

/**
 * A linha de pagamento da parada: "Dinheiro · R$ 84,90 · troco para R$ 100,00".
 *
 * `totalCents` nulo e "ja pago" — decisao do dono: o valor so aparece quando
 * o motoboy vai receber na porta. Troco so faz sentido com valor e em
 * dinheiro; sem `changeForCents` a frase para no valor.
 */
export function paymentLine(
  payment: CourierStopPayment | null,
): Readonly<{ method: string; details: readonly string[] }> | null {
  if (!payment) return null;
  /*
   * COM O ESTADO DO SERVIDOR (Entregas V3 4.2), "Já pago" SO EM `PAID` — que o
   * servidor so diz com prova (V3-PAY05). Pix online nao confirmado, cortesia
   * e parceiro dizem o que sao; so a API anterior, sem `state`, cai na leitura
   * legada de "total nulo".
   */
  const state = payment.state;
  if (state && state !== "DUE")
    return {
      method: ct.stop.door[state as keyof typeof ct.stop.door] ?? ct.stop.door.UNKNOWN,
      details:
        state === "ONLINE_PENDING" && payment.totalCents !== null
          ? [formatMoney(payment.totalCents)]
          : [],
    };
  if (payment.totalCents === null) return { method: ct.stop.paid, details: [] };
  const details = [formatMoney(payment.totalCents)];
  if (
    payment.changeForCents !== null &&
    payment.changeForCents > payment.totalCents
  ) {
    details.push(legacyPaymentText.changeFor(formatMoney(payment.changeForCents)));
  }
  return { method: legacyPaymentText.paymentMethod(payment.method), details };
}

/* ── Como o cliente pagou: o seletor que acompanha o "Entreguei" ─────────── */

/**
 * A PARADA QUE VIROU ATIVA depois de um toque — a primeira aberta na view que
 * o servidor acabou de devolver, ou `null` quando nao sobrou nenhuma. E dela
 * que a frase de sucesso do "Entreguei" tira "Próxima: <codigo> · <bairro>".
 */
export function nextOpenStop(view: CourierRunView): CourierStop | null {
  const states = stopStates(view.run.stops);
  const index = states.findIndex(
    (state) => state === "active" || state === "arrived",
  );
  return index === -1 ? null : (view.run.stops[index] ?? null);
}

export type DeclarationChoice = Readonly<{
  method: CourierDeclaredMethod;
  label: string;
}>;

/**
 * O QUE O SELETOR OFERECE nesta parada — e so o que faz sentido nela.
 *
 *   - `choices` vazio: a unica duvida e a NOTA (dinheiro sem nota combinada);
 *     a forma e dinheiro por definicao e so o campo "Nota recebida" aparece.
 *   - cartao na porta: so Credito/Debito — foi isso que a maquininha decidiu.
 *   - sem forma nenhuma (`UNKNOWN`): as cinco.
 *
 * `tenderedPrefillCents` e o total a receber, que e o que o campo da nota
 * mostra antes de ele mexer: a nota exata e o caso comum, e ele so digita
 * quando o cliente deu outra.
 *
 * `null` quando o servidor nao pediu (`needsDeclaration` falso) — pago,
 * cortesia, pix, vale, dinheiro com nota combinada, ou ja declarado. A tela
 * entao nao desenha nada, e o "Entreguei" e o de sempre.
 */
export type DeclarationPlan = Readonly<{
  choices: readonly DeclarationChoice[];
  tenderedPrefillCents: number | null;
}>;

const CHOICE: Record<CourierDeclaredMethod, DeclarationChoice> = {
  CASH: { method: "CASH", label: ct.declare.cash },
  CREDIT_MACHINE: { method: "CREDIT_MACHINE", label: ct.declare.credit },
  DEBIT_MACHINE: { method: "DEBIT_MACHINE", label: ct.declare.debit },
  PIX_EXTERNAL: { method: "PIX_EXTERNAL", label: ct.declare.pix },
  VOUCHER: { method: "VOUCHER", label: ct.declare.voucher },
};

export function declarationPlan(stop: CourierStop): DeclarationPlan | null {
  const payment = stop.payment;
  if (!payment || !payment.needsDeclaration) return null;
  if (payment.method === "CARD_ON_DELIVERY" || payment.method === "CARD") {
    return {
      choices: [CHOICE.CREDIT_MACHINE, CHOICE.DEBIT_MACHINE],
      tenderedPrefillCents: null,
    };
  }
  if (payment.method === "CASH_ON_DELIVERY" || payment.method === "CASH") {
    return { choices: [], tenderedPrefillCents: payment.totalCents };
  }
  return {
    choices: [
      CHOICE.CASH,
      CHOICE.CREDIT_MACHINE,
      CHOICE.DEBIT_MACHINE,
      CHOICE.PIX_EXTERNAL,
      CHOICE.VOUCHER,
    ],
    tenderedPrefillCents: payment.totalCents,
  };
}

/** "84,90" — o valor em reais como o campo da nota o mostra, sem simbolo. */
export function formatTenderedInput(cents: number): string {
  return (cents / 100).toFixed(2).replace(".", ",");
}

/**
 * O QUE ELE DIGITOU NO CAMPO DA NOTA, em centavos — ou a recusa honesta.
 *
 *   `none` ..... campo vazio: ele apagou de proposito, e a nota fica sem dizer
 *                (a forma dinheiro ainda vale).
 *   `invalid` .. texto que nao e um valor em reais (letras, tres casas,
 *                separador de milhar): a tela NAO manda um numero que nao
 *                entende — dizer "R$ 1,00" onde ele escreveu "1.000" seria
 *                inventar dinheiro.
 *   `cents` .... "100", "100,00", "100.5" e "R$ 100" sao a mesma nota.
 */
export type TenderedInput =
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "invalid" }>
  | Readonly<{ kind: "cents"; cents: number }>;

export function parseTendered(text: string): TenderedInput {
  const trimmed = text.replace(/R\$/gi, "").replace(/\s/g, "");
  if (trimmed === "") return { kind: "none" };
  const match = /^(\d{1,7})(?:[.,](\d{1,2}))?$/.exec(trimmed);
  if (!match) return { kind: "invalid" };
  const cents = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return cents > 0 ? { kind: "cents", cents } : { kind: "invalid" };
}

/** O que ele escolheu e digitou na parada que pede declaracao. */
export type DeclarationDraft = Readonly<{
  stopId: string;
  method: CourierDeclaredMethod | null;
  /** O texto do campo da nota; `null` = nao mexeu, vale o pre-preenchido. */
  tendered: string | null;
  /**
   * A PORTA v2 (Entregas V3 4.3): a excecao escolhida em "Pagou de outra
   * forma" (`split`, `partial`, `none`, `unknown`; nulo = uma forma so), o
   * valor digitado, a segunda forma do split e o motivo.
   */
  mode?: string | null;
  amount?: string | null;
  method2?: string | null;
  reason?: string | null;
}> | null;

export type DeclarationRequest =
  | Readonly<{ ok: true; declaration: CourierDeliveredDeclaration | null }>
  | Readonly<{ ok: false; error: string }>;

/**
 * O CORPO QUE O "ENTREGUEI" LEVA — montado do plano e do rascunho.
 *
 * NUNCA BLOQUEIA POR FALTA DE RESPOSTA: sem plano, ou com plano e nenhuma
 * forma escolhida, o toque sobe sem corpo, como sempre. O unico `ok: false` e
 * a nota ilegivel — e ai a tela diz o que corrigir em vez de mandar um numero
 * que nao entendeu ou de descartar em silencio o que ele escreveu.
 *
 * Na parada em que so a nota e duvida, a forma e dinheiro por definicao e o
 * campo ja vem com o total: o toque sem mexer em nada declara a nota exata,
 * que e o que ele viu na tela antes de tocar.
 */
export function declarationRequest(
  stop: CourierStop,
  draft: DeclarationDraft,
): DeclarationRequest {
  const plan = declarationPlan(stop);
  if (!plan) return { ok: true, declaration: null };
  const own = draft?.stopId === stop.deliveryId ? draft : null;
  const method = plan.choices.length === 0 ? "CASH" : (own?.method ?? null);
  if (method === null) return { ok: true, declaration: null };
  if (method !== "CASH") return { ok: true, declaration: { paymentMethod: method } };
  const text =
    own?.tendered ??
    (plan.tenderedPrefillCents === null
      ? ""
      : formatTenderedInput(plan.tenderedPrefillCents));
  const tendered = parseTendered(text);
  if (tendered.kind === "invalid") return { ok: false, error: ct.declare.invalid };
  return {
    ok: true,
    declaration:
      tendered.kind === "none"
        ? { paymentMethod: "CASH" }
        : { paymentMethod: "CASH", tenderedCents: tendered.cents },
  };
}

/**
 * O RESUMO CURTO DA VOLTA: quantas paradas desta rota estao relatadas e
 * quantas ja levam a forma declarada. Contagens da view, e nada de dinheiro —
 * a especie esperada e conta do recolhimento, na loja.
 */
export function returnSummary(
  view: CourierRunView,
): Readonly<{ reported: number; declared: number }> {
  const reported = view.run.stops.filter(
    (stop) => stop.status !== "CANCELLED" && isReported(stop),
  );
  return {
    reported: reported.length,
    declared: reported.filter(
      (stop) =>
        stop.payment?.declared != null || stop.payment?.declaration != null,
    ).length,
  };
}

/** `tel:` a partir do que o servidor mandou; `null` quando nao ha numero. */
export function telHref(phone: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 8) return null;
  if (phone.trim().startsWith("+")) return `tel:+${digits}`;
  if (
    (digits.length === 12 || digits.length === 13) &&
    digits.startsWith("55")
  ) {
    return `tel:+${digits}`;
  }
  if (digits.length === 10 || digits.length === 11) return `tel:+55${digits}`;
  return `tel:${digits}`;
}

/* ── A porta v2 (Entregas V3 4.3): o que o "Concluir" declara ─────────────── */

/** Os motivos do "nao recebi"/"recebi so uma parte", na ordem da tela. */
export const PAY_REASONS = [
  "CUSTOMER_REFUSED",
  "CARD_DECLINED",
  "CUSTOMER_CLAIMS_PAID_ONLINE",
  "PAY_LATER",
  "NO_CHANGE",
  "OTHER",
] as const;

/** A forma que a porta ja espera, quando e uma so (cartao pede a bandeira). */
const EXPECTED: Record<string, string> = {
  CASH_ON_DELIVERY: "CASH",
  PIX_ON_DELIVERY: "PIX_EXTERNAL",
  VOUCHER_ON_DELIVERY: "VOUCHER",
};

/**
 * O QUE FALTA RECEBER nesta porta, pela tela v2 — ou nulo quando nao ha
 * dinheiro a receber (pago, cortesia, parceiro): ai o botao e so "Concluir
 * entrega" e o corpo nao leva pagamento.
 */
export function doorDue(stop: CourierStop): number | null {
  const payment = stop.payment;
  return payment?.state === "DUE" || payment?.state === "ONLINE_PENDING"
    ? (payment.basis?.dueCents ?? payment.totalCents)
    : null;
}

/** A nota COMBINADA no pedido, pronta para o campo — identificada, nao prova. */
export function agreedNote(stop: CourierStop): number | null {
  const note = stop.payment?.changeForCents ?? null;
  return note !== null && note > (doorDue(stop) ?? 0) ? note : null;
}

const word = (method: string) =>
  method === "PIX_EXTERNAL"
    ? "Pix"
    : ct.declare.method(method).toLowerCase();

export type PayChoice = Readonly<{
  label: string;
  /** Ausente = nada a declarar (porta sem dinheiro). */
  payment?: Readonly<Record<string, unknown>>;
  /** Ainda falta escolher (a forma, o valor): o botao fica apagado. */
  wait?: boolean;
  /** O toque nao sai: a tela diz o que corrigir. */
  error?: string;
  danger?: boolean;
  /** A forma da primeira parte, quando ja se sabe (o campo da nota depende dela). */
  method?: string;
}>;

/**
 * O "CONCLUIR" DESTA PORTA — o rotulo que diz o que ele declara e o
 * pagamento que o corpo leva, montados do MESMO rascunho (um envio so).
 * `pick` e a bandeira do botao de cartao tocado.
 */
export function payChoice(
  stop: CourierStop,
  draft: DeclarationDraft,
  pick: string | null = null,
): PayChoice {
  const due = doorDue(stop);
  if (due === null) return { label: ct.pay.done };
  const own = draft?.stopId === stop.deliveryId ? draft : null;
  const mode = own?.mode ?? null;
  const reason = own?.reason ? { reasonCode: own.reason } : {};
  if (mode === "none")
    return {
      label: ct.pay.none,
      danger: true,
      payment: { outcome: "NOT_RECEIVED", ...reason },
    };
  if (mode === "unknown")
    return { label: ct.pay.unknown, payment: { outcome: "METHOD_UNKNOWN" } };
  const allowed: readonly string[] = stop.payment?.allowedMethods ?? [];
  // A forma escolhida, senao a que a porta ja espera (nunca no cartao, que
  // pede a bandeira, nem no Pix online nao confirmado, D4).
  const method =
    pick ?? own?.method ?? EXPECTED[stop.payment?.method ?? ""] ?? null;
  if (!method || !allowed.includes(method))
    return { label: ct.pay.choose, wait: true };
  let cents = due;
  if (mode) {
    const typed = parseTendered(own?.amount ?? "");
    if (typed.kind !== "cents" || typed.cents >= due)
      return { label: ct.pay.amount, wait: true, method };
    cents = typed.cents;
  }
  const part: Record<string, unknown> = { method, amountCents: cents };
  const other = own?.method2 ?? "";
  const choice: PayChoice = {
    method,
    ...(mode === "partial"
      ? {
          label: ct.pay.part(formatMoney(cents), formatMoney(due)),
          payment: { outcome: "PARTIAL", parts: [part], ...reason },
        }
      : mode === "split"
        ? other && other !== method && allowed.includes(other)
          ? {
              label: ct.pay.split(
                formatMoney(cents),
                word(method),
                formatMoney(due - cents),
                word(other),
              ),
              payment: {
                outcome: "RECEIVED",
                parts: [part, { method: other, amountCents: due - cents }],
              },
            }
          : { label: ct.pay.choose, wait: true }
        : {
            label: ct.pay.got(formatMoney(due), word(method)),
            payment: { outcome: "RECEIVED", parts: [part] },
          }),
  };
  // A nota so em dinheiro, e so quando ha uma: sem nota e sem troco.
  // So sem modo: na divisao a parte em dinheiro e o valor digitado, e o campo
  // da nota nem aparece (uma nota escondida nunca entra no corpo).
  if (method !== "CASH" || mode !== null || choice.wait) return choice;
  const note = agreedNote(stop);
  const tendered = parseTendered(
    own?.tendered ?? (note === null ? "" : formatTenderedInput(note)),
  );
  if (tendered.kind === "invalid") return { ...choice, error: ct.declare.invalid };
  if (tendered.kind === "cents") {
    if (tendered.cents < cents) return { ...choice, error: ct.pay.short };
    part.tenderedCents = tendered.cents;
  }
  return choice;
}

/**
 * O QUE ELE JA INFORMOU nesta porta (a revisao atual da declaracao, 4.3), em
 * palavras: as partes como o servidor as gravou, ou o desfecho sem partes.
 */
export function toldText(declaration: DoorDeclaration): string {
  return declaration.parts.length
    ? declaration.parts
        .map((part) => `${formatMoney(part.amountCents)} em ${word(part.method)}`)
        .join(" + ")
    : (ct.pay.modes[
        declaration.outcome === "NOT_RECEIVED" ? "none" : "unknown"
      ] ?? "");
}
