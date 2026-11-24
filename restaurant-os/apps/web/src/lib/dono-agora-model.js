/**
 * A TELA AGORA DO APP DO DONO (v2) em regra pura: em que estado a tela esta
 * (com copia, sem copia, erro, sem permissao, sem conexao, fora do
 * expediente), quais blocos aparecem, a frase de idade do dado e as frases
 * de cada bloco (comparacao, pedidos ao vivo, mais pedido, ontem, abre as).
 *
 * Regras que vieram do diagnostico da v1:
 *  - Com copia no aparelho NUNCA ha esqueleto: o dado aparece na hora com o
 *    carimbo ("Atualizado as 20:14") e o novo chega por tras.
 *  - Erro de rede nunca apaga o que ja esta na tela; sem copia, "Sem conexao"
 *    com "Tentar de novo" (e nunca a tela de entrar).
 *  - Copia de OUTRO dia da loja nao se passa por hoje: o titulo vira "Vendido
 *    em 22/11" e os pedidos ao vivo somem (seriam os de ontem).
 *  - Sem permissao, o bloco some (nao mostra zero).
 *  - A atualizacao de 20 em 20 s nao pisca "Atualizando": so aparece quando o
 *    dado na tela tem mais de 1 minuto.
 *
 * Toda frase sai como `{ key, vars }` (catalogo `dono/screens/texts.pt-BR.ts`);
 * um valor `{ key }` dentro de `vars` e outro texto do catalogo.
 * Sem DOM e sem React: testado em `dono-agora-model.test.mjs`.
 */
import {
  calendarDayDiff,
  clockAt,
  dayKeyAt,
  dayKeyDiff,
  msOf,
  shortDateAt,
  weekdayOfDayKey,
  whenOf,
} from "./dono-time.js";

/** Idade a partir da qual o carimbo diz "Atualizando" durante a leitura. */
export const DONO_STALE_STAMP_MS = 60_000;

/* ------------------------------------------------------------- carimbo */

/**
 * "Atualizado agora" (menos de 1 min), "Atualizado as 20:14" (hoje),
 * "Atualizado ontem, 22:10", "Atualizado em 21/11, 22:10". Relogio do
 * aparelho dos dois lados (`dataUpdatedAt` e `nowMs`).
 */
export function ageLine(updatedAtMs, nowMs, region) {
  const at = msOf(updatedAtMs);
  if (at === null || at <= 0) return null;
  if (nowMs - at < 60_000) return { key: "stamp.now", vars: {} };
  const time = clockAt(at, region);
  const diff = calendarDayDiff(at, nowMs, region.timeZone);
  if (diff === null || diff <= 0) return { key: "stamp.at", vars: { time } };
  if (diff === 1) return { key: "stamp.yesterday", vars: { time } };
  return { key: "stamp.date", vars: { time, date: shortDateAt(at, region) } };
}

/** A faixa global sem conexao: "Sem conexao: mostrando 20:14" (ou so "Sem conexao"). */
export function offlineLine(updatedAtMs, region) {
  const at = msOf(updatedAtMs);
  if (at === null || at <= 0) return { key: "offline.plain", vars: {} };
  return { key: "offline.at", vars: { time: clockAt(at, region) } };
}

/* -------------------------------------------------------------- estados */

/**
 * @param {{
 *   home: { data?: any, status?: string, isFetching?: boolean, isError?: boolean, dataUpdatedAt?: number },
 *   can: Record<string, boolean> | null | undefined,
 *   online: boolean,
 *   deviceNowMs: number,
 *   serverNowMs: number,
 *   region: { timeZone: string, locale: string },
 * }} input
 */
export function agoraView({ home, can, online, deviceNowMs, serverNowMs, region }) {
  const allow = {
    stores: can?.stores === true,
    alerts: can?.alerts === true,
    sales: can?.sales === true,
    orders: can?.orders === true,
  };
  const noBlocks = { stores: false, need: false, sales: false, live: false, hot: false, yesterday: false, opens: false };
  if (!allow.stores && !allow.alerts && !allow.sales && !allow.orders) {
    return { mode: "denied", stamp: null, retry: false, afterHours: false, oldDay: false, blocks: noBlocks };
  }
  const data = home?.data ?? null;
  if (!data) {
    if (!online) return { mode: "offline", stamp: null, retry: true, afterHours: false, oldDay: false, blocks: noBlocks };
    if (home?.status === "error") return { mode: "error", stamp: null, retry: true, afterHours: false, oldDay: false, blocks: noBlocks };
    return { mode: "loading", stamp: null, retry: false, afterHours: false, oldDay: false, blocks: noBlocks };
  }

  const today = dayKeyAt(serverNowMs, region.timeZone);
  const oldDay = typeof data.day === "string" && data.day !== "" && today !== "" && data.day !== today;
  const sold = (data.sales?.orders ?? 0) > 0 || (data.sales?.revenueCents ?? 0) > 0;
  const afterHours = !oldDay && data.open?.state !== "open" && !sold;

  const updatedAt = home?.dataUpdatedAt ?? 0;
  let stamp = ageLine(updatedAt, deviceNowMs, region);
  let retry = false;
  if (online && home?.isFetching && deviceNowMs - updatedAt > DONO_STALE_STAMP_MS) {
    stamp = { key: "stamp.updating", vars: {} };
  } else if (online && home?.isError && !home?.isFetching) {
    stamp = { key: "stamp.failed", vars: { time: clockAt(updatedAt, region) } };
    retry = true;
  }

  const hasNeed = Array.isArray(data.need?.top);
  return {
    mode: "ready",
    stamp,
    retry,
    afterHours,
    oldDay,
    blocks: {
      stores: allow.stores && Number(data.stores?.total) > 0,
      need: allow.alerts && hasNeed,
      sales: allow.sales && !afterHours,
      live: allow.orders && !afterHours && !oldDay,
      hot: allow.sales && !afterHours && !oldDay && Array.isArray(data.hot) && data.hot.length > 0,
      yesterday: allow.sales && afterHours && data.yesterday != null,
      opens: afterHours,
    },
  };
}

/* --------------------------------------------------------------- blocos */

/** "Vendido hoje" ou, com copia de outro dia, "Vendido em 22/11". */
export function salesTitle(view, data, region) {
  if (!view.oldDay) return { key: "sales.today", vars: {} };
  const ms = Date.parse(`${data.day}T12:00:00Z`);
  const date = Number.isFinite(ms) ? shortDateAt(ms, { ...region, timeZone: "UTC" }) : data.day;
  return { key: "sales.day", vars: { date } };
}

const pct = (now, before) => Math.round((Math.abs(now - before) / before) * 100);

/**
 * A linha de comparacao: "2% acima da sexta passada", "3% abaixo do sabado
 * passado", "Mesmo ritmo da sexta passada", "Sem venda na sexta passada ate
 * esta hora". O artigo sai do dia da semana (o mesmo dia, 7 dias antes).
 */
export function compareLine(data) {
  const compare = data?.sales?.compare;
  if (!compare) return null;
  const now = Math.max(0, data.sales.revenueCents ?? 0);
  const before = Math.max(0, compare.untilNowCents ?? 0);
  const weekday = weekdayOfDayKey(data.day ?? "");
  const of = weekday === null ? { key: "wd.of.x", vars: { label: compare.label ?? "" } } : { key: `wd.of.${weekday}` };
  const at = weekday === null ? { key: "wd.in.x", vars: { label: compare.label ?? "" } } : { key: `wd.in.${weekday}` };
  if (before === 0) return now > 0 ? { key: "cmp.noneThen", vars: { day: at } } : null;
  const value = pct(now, before);
  if (value === 0) return { key: "cmp.same", vars: { day: of } };
  return { key: now > before ? "cmp.up" : "cmp.down", vars: { pct: value, day: of } };
}

/** "13 pedidos em andamento" e, ao lado, "2 atrasados". */
export function liveLines(live) {
  const active = Math.max(0, Math.round(live?.active ?? 0));
  const late = Math.max(0, Math.round(live?.late ?? 0));
  const main =
    active === 0 ? { key: "live.none", vars: {} } : active === 1 ? { key: "live.one", vars: {} } : { key: "live.many", vars: { n: active } };
  const lateLine = late === 0 ? null : late === 1 ? { key: "late.one", vars: {} } : { key: "late.many", vars: { n: late } };
  return { main, late: lateLine, active, lateCount: late };
}

/** O mais pedido do dia (so o primeiro), ou `null`. */
export function hotLine(hot) {
  const top = Array.isArray(hot) ? hot.find((item) => item && typeof item.name === "string" && item.name.trim()) : null;
  if (!top) return null;
  return { key: "hot.line", vars: { name: top.name.trim(), qty: Math.max(0, Math.round(top.qty ?? 0)) } };
}

/** O cartao "Ontem": valor, pedidos e a comparacao com uma semana antes. */
export function yesterdayLines(data) {
  const y = data?.yesterday;
  if (!y) return null;
  const orders = Math.max(0, Math.round(y.orders ?? 0));
  const ordersLine = orders === 1 ? { key: "yesterday.orders.one", vars: {} } : { key: "yesterday.orders.many", vars: { n: orders } };
  let compare = null;
  const weekday = weekdayOfDayKey(data.day ?? "", -1);
  const before = Math.max(0, y.compareCents ?? 0);
  if (before > 0 && weekday !== null) {
    const value = pct(Math.max(0, y.revenueCents ?? 0), before);
    const of = { key: `wd.of.${weekday}` };
    compare = value === 0 ? { key: "cmp.same", vars: { day: of } } : { key: (y.revenueCents ?? 0) > before ? "cmp.up" : "cmp.down", vars: { pct: value, day: of } };
  }
  return { cents: Math.max(0, y.revenueCents ?? 0), orders: ordersLine, compare };
}

/** "Abre as 18:00", "Abre amanha as 11:00", "Abre em 25/11 as 18:00", ou sem hora. */
export function opensLine(open, nowMs, region) {
  const at = msOf(open?.opensAt);
  if (at === null || at <= nowMs) return { key: "opens.unknown", vars: {} };
  const when = whenOf(at, nowMs, region);
  if (when.kind === "today") return { key: "opens.today", vars: { time: when.time } };
  if (when.kind === "tomorrow") return { key: "opens.tomorrow", vars: { time: when.time } };
  return { key: "opens.date", vars: { time: when.time, date: when.date } };
}

/* ------------------------------------------------------ precisa de voce */

const NEED_GO = { store: "need.go.store", order: "need.go.order", product: "need.go.product", alert: "need.go.alert" };

/**
 * Para onde a acao de um aviso leva NESTA fatia: aviso de loja abre a folha
 * Lojas naquela loja; o resto abre o detalhe simples do aviso (pedido,
 * produto e a fila de avisos chegam nas proximas etapas).
 */
export function needAction(need) {
  const type = need?.target?.type;
  const key = NEED_GO[type] ?? "need.go.alert";
  if (type === "store") return { key, route: { folha: "lojas", loja: need.target.id || null } };
  return { key, route: { folha: "aviso", aviso: need?.id ?? null } };
}

/** As ate 3 linhas e, se houver mais, a linha "Ver os 5 avisos". */
export function needRows(need) {
  const top = Array.isArray(need?.top) ? need.top.slice(0, 3) : [];
  const rows = top.map((item) => ({ id: item.id, title: item.title, detail: item.detail, severity: item.severity, since: item.since, action: needAction(item) }));
  const open = Math.max(rows.length, Math.round(need?.open ?? 0));
  const more = open > rows.length ? { key: "need.more", vars: { n: open } } : null;
  return { rows, more, empty: rows.length === 0 };
}

/** Diferenca em dias entre a copia e hoje (para a sonda e o carimbo). */
export function copyAgeDays(data, serverNowMs, timeZone) {
  if (!data?.day) return null;
  return dayKeyDiff(data.day, dayKeyAt(serverNowMs, timeZone));
}
