/**
 * LOJAS DO APP DO DONO (v2) em regra pura: a faixa de lojas da tela Agora, a
 * linha de cada canal na folha Lojas, a folha de pausa (canais, prazos, a
 * frase exata do botao), o plano otimista e o desfazer sobre `OwnerStores`, e
 * a leitura do resultado canal a canal.
 *
 * Contrato: `apps/web/src/dono/contract.ts` (`OwnerHome.stores`,
 * `OwnerStores`, `OwnerStoreWriteResult`). O servidor ja so manda canal
 * CONECTADO; aqui nada inventa canal que nao veio.
 *
 * O que a v1 errou e aqui nao pode voltar (diagnostico de 23-24/11):
 *  - D1: os canais escolhidos sao EXATAMENTE os que vao no corpo. Pausar a
 *    loja online nunca leva o iFood junto. O corpo sai dos PARES escolhidos
 *    (`groupPairs`), nunca de um "pausar a loja inteira" implicito.
 *  - D2: nada some nem trava esperando o parceiro; o retorno e por canal.
 *  - D6: nada de "ainda aberta" adivinhado: o que vale e o resultado do
 *    servidor (`readWriteResult`) e, depois, o `stores` que ele devolve.
 *  - "Ate eu reabrir" (7 dias escondidos) nao existe: o prazo longo e
 *    "Ate fechar hoje", e so quando a loja informa `closesAt`.
 *
 * Toda frase sai como `{ key, vars }`: a chave e do catalogo
 * `dono/screens/texts.pt-BR.ts`; a tela chama `t(key, vars)`.
 * Sem DOM e sem React: testado em `dono-stores-model.test.mjs`.
 */
import {
  agoParts,
  agoShort,
  calendarDayDiff,
  clockAt,
  endAfterMinutes,
  minutesUntil,
  msOf,
  whenOf,
} from "./dono-time.js";

/** Ordem fixa dos canais em toda lista. */
export const DONO_CHANNELS = Object.freeze(["online", "ifood", "ninetynine"]);

/** As escolhas de prazo da folha de pausa. */
export const DONO_PAUSE_MINUTES = Object.freeze([30, 60, 120]);

/** O prazo que ja vem marcado. */
export const DONO_PAUSE_DEFAULT = "60";

/** Quanto tempo "Desfazer" e "Pausar de novo" ficam na tela. */
export const DONO_UNDO_MS = 10_000;

/** "Ate fechar hoje" so aparece se faltar pelo menos isto para fechar. */
export const DONO_CLOSE_MIN_MS = 5 * 60_000;

const channelRank = (key) => {
  const index = DONO_CHANNELS.indexOf(key);
  return index === -1 ? DONO_CHANNELS.length : index;
};

/** Chave de texto do nome do canal (canal desconhecido tem nome generico). */
export function channelNameKey(key) {
  return DONO_CHANNELS.includes(key) ? `ch.${key}` : "ch.other";
}

const pairId = (storeId, channel) => `${storeId}\u0000${channel}`;

/* ------------------------------------------------------- estado de canal */

/**
 * O estado que vale AGORA (relogio do servidor): pausa com prazo vencido e
 * "voltando" (o servidor ainda nao releu), nunca "em pausa" mentindo.
 *
 * @returns {"open"|"paused"|"closed"|"offline"|"unknown"|"returning"}
 */
export function effectiveState(channel, nowMs) {
  const state = channel?.state;
  if (state === "paused") {
    const until = msOf(channel.until);
    if (until !== null && until <= nowMs) return "returning";
    return "paused";
  }
  if (state === "open" || state === "closed" || state === "offline") return state;
  return "unknown";
}

/** A frase de um prazo: `prefix` + `.until` / `.tomorrow` / `.date` / `.open`. */
function untilPhrase(prefix, until, nowMs, region, vars = {}) {
  const when = whenOf(until, nowMs, region);
  if (!when) return { key: `${prefix}.open`, vars };
  if (when.kind === "today") return { key: `${prefix}.until`, vars: { ...vars, time: when.time } };
  if (when.kind === "tomorrow") return { key: `${prefix}.tomorrow`, vars: { ...vars, time: when.time } };
  return { key: `${prefix}.date`, vars: { ...vars, time: when.time, date: when.date } };
}

/**
 * A linha de estado de um canal na folha Lojas: o estado, ate quando, e quem
 * fez (`by`: "por Ana", ou "por voce" quando foi o proprio usuario).
 *
 * @param {any} channel `OwnerStoreChannel`
 * @param {{ nowMs: number, region: { timeZone: string, locale: string }, userName?: string | null }} ctx
 */
export function channelLine(channel, ctx) {
  const { nowMs, region } = ctx;
  const state = effectiveState(channel, nowMs);
  let main;
  if (state === "open") main = { key: "st.open", vars: {} };
  else if (state === "paused") main = untilPhrase("st.paused", channel.until, nowMs, region);
  else if (state === "returning") main = { key: "st.returning", vars: {} };
  else if (state === "closed") {
    main = msOf(channel.since) !== null
      ? { key: "st.closed.since", vars: { time: clockAt(channel.since, region) } }
      : { key: "st.closed", vars: {} };
  } else if (state === "offline") main = { key: "st.offline", vars: {} };
  else main = { key: "st.unknown", vars: {} };

  let by = null;
  if ((state === "paused" || state === "closed") && typeof channel.byName === "string" && channel.byName.trim()) {
    const name = channel.byName.trim();
    const mine = ctx.userName && name.toLocaleLowerCase() === String(ctx.userName).trim().toLocaleLowerCase();
    const at = msOf(channel.since) !== null && state === "paused" ? clockAt(channel.since, region) : null;
    by = mine
      ? { key: at ? "st.byYouAt" : "st.byYou", vars: at ? { time: at } : {} }
      : { key: at ? "st.byAt" : "st.by", vars: at ? { name, time: at } : { name } };
  }
  const tone = state === "open" ? "ok" : state === "paused" || state === "returning" ? "warn" : state === "unknown" ? "info" : "alert";
  return { state, tone, main, by, note: typeof channel.note === "string" && channel.note.trim() ? channel.note.trim() : null };
}

/* ------------------------------------------------------ faixa de lojas */

const ISSUE_RANK = { closed: 0, offline: 1, unknown: 2 };

/**
 * A faixa das lojas no topo de Agora, a partir de `OwnerHome.stores` (+
 * `open`). Uma linha principal (a mais grave), uma segunda opcional e a acao.
 *
 * Prioridade: no expediente (ou estado desconhecido), problema (fechou, fora
 * do ar, sem resposta) vence pausa; pausa vence "vendendo". Fora do
 * expediente, "fechado" e o normal e nao vira problema: so a pausa (a
 * esquecida, de manha) ainda aparece.
 *
 * @param {any} home `OwnerHome` (usa `stores` e `open`)
 * @param {{ nowMs: number, region: { timeZone: string, locale: string } }} ctx
 * @returns {null | { tone: "ok"|"warn"|"alert"|"info", main: {key:string,vars:object}, extra: null | {key:string,vars:object}, action: null | { kind: "reopen", storeIds: string[], pairs: Array<{storeId:string,channel:string}> } | { kind: "see", storeId: string } }}
 */
export function storesStrip(home, ctx) {
  const stores = home?.stores;
  if (!stores || !Number.isFinite(stores.total) || stores.total <= 0) return null;
  const { nowMs, region } = ctx;
  const afterHours = home?.open?.state === "closed";
  const issues = Array.isArray(stores.issues) ? stores.issues : [];

  const paused = issues.filter((issue) => effectiveState(issue, nowMs) === "paused");
  const problems = afterHours
    ? []
    : issues
        .filter((issue) => issue.state === "closed" || issue.state === "offline" || issue.state === "unknown")
        .sort((a, b) => ISSUE_RANK[a.state] - ISSUE_RANK[b.state] || (msOf(b.since) ?? 0) - (msOf(a.since) ?? 0));

  const pausedLine = pausedSummary(paused, nowMs, region);
  const reopen = paused.length
    ? {
        kind: "reopen",
        storeIds: [...new Set(paused.map((issue) => issue.storeId))],
        pairs: paused.map((issue) => ({ storeId: issue.storeId, channel: issue.channel })),
      }
    : null;

  if (problems.length > 0) {
    const top = problems[0];
    // Um problema so: a pausa (se houver) vai na segunda linha. Mais de um:
    // a segunda linha conta o resto (pausa incluida), sem esconder nada.
    const others = problems.length - 1 + (pausedLine ? 1 : 0);
    const extra = problems.length === 1 && pausedLine ? pausedLine : others > 0 ? moreLine(others) : null;
    return {
      tone: top.state === "unknown" ? "info" : "alert",
      main: problemPhrase(top, nowMs),
      extra,
      action: { kind: "see", storeId: top.storeId },
    };
  }
  if (pausedLine) {
    return { tone: "warn", main: pausedLine, extra: null, action: reopen };
  }
  if (afterHours) {
    return { tone: "info", main: { key: "strip.afterHours", vars: {} }, extra: null, action: null };
  }
  const selling = Math.max(0, Math.min(stores.total, Math.round(stores.selling ?? 0)));
  if (selling < stores.total) {
    return {
      tone: selling === 0 ? "alert" : "warn",
      main: { key: "strip.partial", vars: { selling, total: stores.total } },
      extra: null,
      action: null,
    };
  }
  if (stores.total === 1) return { tone: "ok", main: { key: "strip.ok.single", vars: {} }, extra: null, action: null };
  return { tone: "ok", main: { key: "strip.ok.many", vars: { n: stores.total } }, extra: null, action: null };
}

function moreLine(count) {
  return count === 1 ? { key: "strip.more.one", vars: {} } : { key: "strip.more.many", vars: { n: count } };
}

function problemPhrase(issue, nowMs) {
  const vars = { channel: { key: channelNameKey(issue.channel) }, store: issue.storeName ?? "" };
  if (issue.state === "offline") return { key: "strip.offline", vars };
  if (issue.state === "unknown") return { key: "strip.unknown", vars };
  const ago = agoParts(issue.since, nowMs);
  if (!ago) return { key: "strip.closed.plain", vars };
  if (ago.unit === "now") return { key: "strip.closed.now", vars };
  return { key: "strip.closed.ago", vars: { ...vars, ago: agoShort(ago) } };
}

/** A frase das pausas vivas: uma loja (com 1 canal ou varios) ou varias lojas. */
function pausedSummary(paused, nowMs, region) {
  if (paused.length === 0) return null;
  const byStore = new Map();
  for (const issue of paused) {
    const list = byStore.get(issue.storeId) ?? [];
    list.push(issue);
    byStore.set(issue.storeId, list);
  }
  if (byStore.size > 1) return { key: "strip.paused.many", vars: { n: byStore.size } };
  const list = [...byStore.values()][0];
  const store = list[0].storeName ?? "";
  // Pausa sem fim conhecido vence; senao, a que acaba mais tarde.
  const open = list.some((issue) => msOf(issue.until) === null);
  const until = open ? null : Math.max(...list.map((issue) => msOf(issue.until)));
  if (list.length === 1) {
    return untilPhrase("strip.pausedChannel", until, nowMs, region, { channel: { key: channelNameKey(list[0].channel) }, store });
  }
  return untilPhrase("strip.pausedStore", until, nowMs, region, { store });
}

/* ------------------------------------------------------- folha de pausa */

/** Lojas que a folha mostra: todas, ou a de `storeId` (que pode ter sumido). */
export function targetStores(stores, target) {
  const list = Array.isArray(stores?.stores) ? stores.stores : [];
  if (target === "all") return list;
  return list.filter((store) => store.id === target);
}

/**
 * Os chips de canal da folha de pausa: um por canal que existe em alguma das
 * lojas do alvo, na ordem fixa. Selecionavel = algum par desse canal pode ser
 * pausado. Pre-marcados: os que estao vendendo (ou sem resposta: na duvida,
 * quem abriu a folha quer parar); se nenhum esta vendendo, os pausaveis (para
 * prolongar). `note`: a frase do servidor sobre o canal (por que nao pausa,
 * ou como a pausa funciona nele, ex.: a 99Food so fecha ate reabrir).
 *
 * @returns {Array<{ key: string, nameKey: string, selectable: boolean, preselected: boolean, note: string | null, count: number }>}
 */
export function pauseChips(stores, target, nowMs) {
  const list = targetStores(stores, target);
  const byKey = new Map();
  for (const store of list) {
    for (const channel of store.channels ?? []) {
      const entry = byKey.get(channel.key) ?? { key: channel.key, pausable: 0, selling: 0, note: null };
      if (channel.canPause) {
        entry.pausable += 1;
        const state = effectiveState(channel, nowMs);
        if (state === "open" || state === "unknown" || state === "returning") entry.selling += 1;
      }
      if (!entry.note && typeof channel.note === "string" && channel.note.trim()) {
        entry.note = channel.note.trim();
      }
      byKey.set(channel.key, entry);
    }
  }
  const entries = [...byKey.values()].sort((a, b) => channelRank(a.key) - channelRank(b.key));
  const anySelling = entries.some((entry) => entry.selling > 0);
  return entries.map((entry) => ({
    key: entry.key,
    nameKey: channelNameKey(entry.key),
    selectable: entry.pausable > 0,
    preselected: entry.pausable > 0 && (anySelling ? entry.selling > 0 : true),
    note: entry.note,
    count: entry.pausable,
  }));
}

/** Os pares (loja, canal) que um pedido de pausa toca: existem e podem pausar. */
export function pausePairs(stores, target, channelKeys) {
  const wanted = new Set(channelKeys);
  const pairs = [];
  for (const store of targetStores(stores, target)) {
    for (const channel of store.channels ?? []) {
      if (wanted.has(channel.key) && channel.canPause) pairs.push({ storeId: store.id, channel: channel.key });
    }
  }
  return pairs;
}

/** Os pares que um "Reabrir" toca: em pausa (ou voltando) e que podem reabrir. */
export function reopenPairs(stores, target, channelKeys = null, nowMs = Date.now()) {
  const wanted = channelKeys ? new Set(channelKeys) : null;
  const pairs = [];
  for (const store of targetStores(stores, target)) {
    for (const channel of store.channels ?? []) {
      if (wanted && !wanted.has(channel.key)) continue;
      const state = effectiveState(channel, nowMs);
      if ((state === "paused" || state === "returning") && channel.canReopen) {
        pairs.push({ storeId: store.id, channel: channel.key });
      }
    }
  }
  return pairs;
}

/**
 * Corpos de escrita a partir de pares: lojas com o MESMO conjunto de canais
 * vao juntas (o produto loja x canal e exatamente o que foi escolhido). No
 * caso comum (uma loja, ou todas com os mesmos canais) e UMA chamada.
 */
export function groupPairs(pairs) {
  const byStore = new Map();
  for (const pair of pairs) {
    const set = byStore.get(pair.storeId) ?? new Set();
    set.add(pair.channel);
    byStore.set(pair.storeId, set);
  }
  const groups = new Map();
  for (const [storeId, set] of byStore) {
    const channels = [...set].sort((a, b) => channelRank(a) - channelRank(b));
    const signature = channels.join(",");
    const group = groups.get(signature) ?? { storeIds: [], channels };
    group.storeIds.push(storeId);
    groups.set(signature, group);
  }
  return [...groups.values()];
}

/**
 * As escolhas de prazo: 30 min, 1 h, 2 h e "Ate fechar hoje" (so com
 * `closesAt` hoje, a mais de 5 min, e depois do fim de 2 h nao faria sentido
 * esconder: aparece sempre que valer).
 */
export function durationOptions(closesAt, nowMs, region) {
  const options = DONO_PAUSE_MINUTES.map((minutes) => ({ id: String(minutes), minutes, labelKey: `dur.${minutes}` }));
  const close = msOf(closesAt);
  if (close !== null && close - nowMs >= DONO_CLOSE_MIN_MS && calendarDayDiff(nowMs, close, region.timeZone) <= 1) {
    options.push({ id: "close", minutes: null, labelKey: "dur.close" });
  }
  return options;
}

/** O fim (ms, relogio do servidor) de uma escolha de prazo. */
export function pauseEndMs(optionId, nowMs, closesAt) {
  if (optionId === "close") return msOf(closesAt);
  const minutes = Number(optionId);
  return Number.isFinite(minutes) ? endAfterMinutes(nowMs, minutes) : null;
}

/** O pedido de pausa (sem as lojas/canais) de uma escolha. */
export function pauseTiming(optionId) {
  if (optionId === "close") return { untilClose: true };
  const minutes = Number(optionId);
  return { minutes: Number.isFinite(minutes) && minutes > 0 ? minutes : 60 };
}

/**
 * A frase exata do botao: "Pausar 2 canais ate 21:14", "Pausar 1 canal ate
 * amanha, 00:30", "Pausar 3 canais ate fechar hoje". Sem canal: desligado,
 * "Escolha um canal". Sem conexao: desligado, com o motivo.
 */
export function pauseButton({ pairs, optionId, nowMs, region, closesAt, offline = false }) {
  const n = Array.isArray(pairs) ? pairs.length : Number(pairs) || 0;
  if (offline) return { key: "go.offline", vars: {}, disabled: true };
  if (n === 0) return { key: "go.none", vars: {}, disabled: true };
  const size = n === 1 ? "one" : "many";
  if (optionId === "close") return { key: `go.${size}.close`, vars: { n }, disabled: false };
  const when = whenOf(pauseEndMs(optionId, nowMs, closesAt), nowMs, region);
  if (!when) return { key: "go.none", vars: {}, disabled: true };
  if (when.kind === "today") return { key: `go.${size}.until`, vars: { n, time: when.time }, disabled: false };
  if (when.kind === "tomorrow") return { key: `go.${size}.tomorrow`, vars: { n, time: when.time }, disabled: false };
  return { key: `go.${size}.date`, vars: { n, time: when.time, date: when.date }, disabled: false };
}

/* ----------------------------------------------------- plano otimista */

const cloneStores = (stores) => ({
  ...stores,
  stores: (stores?.stores ?? []).map((store) => ({ ...store, channels: (store.channels ?? []).map((c) => ({ ...c })) })),
});

/**
 * Aplica uma pausa na copia local (antes do servidor responder): os pares
 * viram "paused" com o prazo calculado, desde agora, por quem tocou.
 */
export function applyPause(stores, pairs, { untilIso, nowIso, byName = null }) {
  if (!stores) return stores;
  const wanted = new Set(pairs.map((pair) => pairId(pair.storeId, pair.channel)));
  const next = cloneStores(stores);
  for (const store of next.stores) {
    for (const channel of store.channels) {
      if (!wanted.has(pairId(store.id, channel.key))) continue;
      channel.state = "paused";
      channel.until = untilIso ?? null;
      channel.since = nowIso;
      channel.byName = byName;
    }
  }
  return next;
}

/** Aplica um "Reabrir" na copia local: os pares voltam a vender. */
export function applyReopen(stores, pairs) {
  if (!stores) return stores;
  const wanted = new Set(pairs.map((pair) => pairId(pair.storeId, pair.channel)));
  const next = cloneStores(stores);
  for (const store of next.stores) {
    for (const channel of store.channels) {
      if (!wanted.has(pairId(store.id, channel.key))) continue;
      channel.state = "open";
      channel.until = null;
      channel.since = null;
      channel.byName = null;
    }
  }
  return next;
}

/**
 * Desfaz na copia local SO os pares que falharam, voltando cada um ao que
 * era antes do toque (`snapshot`). O que deu certo fica.
 */
export function rollbackPairs(current, snapshot, pairs) {
  if (!current || !snapshot) return current ?? snapshot;
  const before = new Map();
  for (const store of snapshot.stores ?? []) {
    for (const channel of store.channels ?? []) before.set(pairId(store.id, channel.key), channel);
  }
  const wanted = new Set(pairs.map((pair) => pairId(pair.storeId, pair.channel)));
  const next = cloneStores(current);
  for (const store of next.stores) {
    store.channels = store.channels.map((channel) => {
      const id = pairId(store.id, channel.key);
      return wanted.has(id) && before.has(id) ? { ...before.get(id) } : channel;
    });
  }
  return next;
}

/**
 * A copia de `OwnerHome.stores` que bate com uma lista `OwnerStores` nova:
 * a faixa de Agora muda junto com a folha, sem esperar a proxima leitura.
 * Vendendo = loja com algum canal aberto.
 */
export function homeStoresFrom(stores, nowMs) {
  const list = Array.isArray(stores?.stores) ? stores.stores : [];
  const issues = [];
  let selling = 0;
  for (const store of list) {
    let open = false;
    for (const channel of store.channels ?? []) {
      const state = effectiveState(channel, nowMs);
      if (state === "open" || state === "returning") {
        open = true;
        continue;
      }
      issues.push({
        storeId: store.id,
        storeName: store.name,
        channel: channel.key,
        state: state === "paused" ? "paused" : state,
        until: channel.until ?? null,
        since: channel.since ?? null,
        byName: channel.byName ?? null,
      });
    }
    if (open) selling += 1;
  }
  return { selling, total: list.length, issues };
}

/* ------------------------------------------------- resultado e intencao */

/**
 * O resultado do servidor, par a par, contra os pares que foram pedidos.
 * Par pedido sem linha no resultado conta como falha ("sem resposta"),
 * nunca como sucesso calado.
 *
 * @returns {{ status: "done"|"partial"|"failed", ok: Array<any>, failed: Array<{storeId:string, channel:string, code:string, message:string|null}> }}
 */
export function readWriteResult(results, pairs) {
  const rows = new Map();
  for (const row of Array.isArray(results) ? results : []) rows.set(pairId(row.storeId, row.channel), row);
  const ok = [];
  const failed = [];
  for (const pair of pairs) {
    const row = rows.get(pairId(pair.storeId, pair.channel));
    if (row && row.ok) {
      ok.push({ ...pair, state: row.state, until: row.until ?? null });
    } else {
      const message = row?.error && typeof row.error.message === "string" && row.error.message.trim() ? row.error.message.trim() : null;
      failed.push({ ...pair, code: row?.error?.code ?? (row ? "failed" : "missing"), message });
    }
  }
  const status = failed.length === 0 ? "done" : ok.length === 0 ? "failed" : "partial";
  return { status, ok, failed };
}

/** A frase de um par que falhou: "iFood nao pausou" / "iFood nao reabriu". */
export function failedLine(kind, channel) {
  return { key: kind === "pause" ? "line.notPaused" : "line.notReopened", vars: { channel: { key: channelNameKey(channel) } } };
}

/**
 * A frase de erro de uma escrita que nem chegou a um resultado por canal
 * (erro de transporte do cliente HTTP). `rate` usa o numero do Retry-After.
 *
 * @param {{ kind?: string, retryAfterSec?: number | null } | null | undefined} error
 */
export function writeErrorLine(error) {
  const kind = error?.kind;
  if (kind === "network") return { key: "err.network", vars: {} };
  if (kind === "timeout") return { key: "err.timeout", vars: {} };
  if (kind === "forbidden") return { key: "err.forbidden", vars: {} };
  if (kind === "conflict") return { key: "err.conflict", vars: {} };
  if (kind === "rate") {
    const seconds = Math.max(1, Math.ceil(Number(error?.retryAfterSec) || 60));
    if (seconds < 60) return { key: "err.rate.sec", vars: { n: seconds } };
    const minutes = Math.ceil(seconds / 60);
    return minutes === 1 ? { key: "err.rate.min1", vars: {} } : { key: "err.rate.min", vars: { n: minutes } };
  }
  return { key: "err.other", vars: {} };
}

/** Erro de transporte que pode repetir a MESMA intencao (mesma chave). */
export function isReplayable(error) {
  return ["network", "timeout", "server", "rate"].includes(error?.kind);
}

/**
 * Uma intencao de escrita: o que o dono pediu, os pares, e a chave de
 * idempotencia. A chave nasce no toque e fica com a intencao.
 */
export function makeIntent(kind, pairs, timing, key) {
  return { kind, pairs: pairs.map((pair) => ({ storeId: pair.storeId, channel: pair.channel })), timing: kind === "pause" ? timing : null, key };
}

/** Os corpos (e a chave de cada um) de uma intencao. */
export function intentRequests(intent) {
  return groupPairs(intent.pairs).map((group, index, all) => ({
    key: all.length === 1 ? intent.key : `${intent.key}.${index + 1}`,
    body: intent.kind === "pause" ? { storeIds: group.storeIds, channels: group.channels, ...intent.timing } : { storeIds: group.storeIds, channels: group.channels },
  }));
}

/**
 * A nova tentativa:
 *  - erro de transporte (rede, prazo, servidor, limite): a MESMA intencao, a
 *    MESMA chave. O servidor reconhece e nao faz duas vezes.
 *  - resposta com parte que falhou: uma intencao NOVA so com os pares que
 *    falharam, com chave nova (a velha devolveria o mesmo resultado).
 */
export function retryIntent(intent, failure, newKey) {
  if (failure?.error && isReplayable(failure.error)) return intent;
  if (failure?.outcome && failure.outcome.failed.length > 0) {
    return makeIntent(intent.kind, failure.outcome.failed, intent.timing, newKey);
  }
  return intent;
}

/** "Desfazer" uma pausa que deu certo: reabrir os pares que pausaram. */
export function undoPauseIntent(outcome, newKey) {
  return makeIntent("reopen", outcome.ok, null, newKey);
}

/**
 * "Pausar de novo" depois de reabrir: os mesmos pares, ate o fim que a pausa
 * tinha (o mais tarde entre eles, pela copia de antes). Se o fim ja passou
 * ou era sem hora, 30 min; se era o fechamento, "ate fechar hoje".
 */
export function repauseIntent(snapshot, pairs, { nowMs, closesAt, newKey }) {
  const before = new Map();
  for (const store of snapshot?.stores ?? []) {
    for (const channel of store.channels ?? []) before.set(pairId(store.id, channel.key), channel);
  }
  let latest = null;
  for (const pair of pairs) {
    const until = msOf(before.get(pairId(pair.storeId, pair.channel))?.until);
    if (until !== null && until > nowMs) latest = latest === null ? until : Math.max(latest, until);
  }
  const close = msOf(closesAt);
  let timing;
  if (latest !== null && close !== null && Math.abs(latest - close) < 60_000) timing = { untilClose: true };
  else if (latest !== null) timing = { minutes: Math.max(1, minutesUntil(latest, nowMs)) };
  else timing = { minutes: 30 };
  return makeIntent("pause", pairs, timing, newKey);
}

/** Resumo do que deu certo, para o retorno no proprio elemento. */
export function doneLine(kind, outcome, ctx) {
  const n = outcome.ok.length;
  if (kind === "reopen") return n === 1 ? { key: "done.reopened.one", vars: {} } : { key: "done.reopened.many", vars: { n } };
  const untils = outcome.ok.map((pair) => msOf(pair.until));
  const open = untils.some((value) => value === null);
  const until = open ? null : Math.max(...untils);
  return untilPhrase(n === 1 ? "done.paused.one" : "done.paused.many", until, ctx.nowMs, ctx.region, { n });
}
