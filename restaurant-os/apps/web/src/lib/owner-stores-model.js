/**
 * A ABA LOJAS do app do dono em regra pura: a matriz loja x canal, o texto de
 * cada estado, o que cada toque dispara (rota e permissao) e o que a tela
 * espera ver depois de escrever.
 *
 * De onde vem cada coisa (servidor so leitura, lido no codigo em 20/11/2026):
 *  - `GET /v1/storefront/stores/overview` devolve UM CARTAO POR CONEXAO
 *    (iFood, 99Food) com `partner.state` OPEN/CLOSED/PAUSED/UNKNOWN e
 *    `publicStore.pausedUntil` (a pausa da loja online que vale: a da filial
 *    inteira ou a da marca/principal, a que acaba mais tarde). Marca sem
 *    conexao NAO gera cartao: ela vem da lista de marcas (`GET
 *    /v1/storefront/brands`, que traz `publicPausedUntil`).
 *  - Pausar/reabrir a marca: `POST /v1/storefront/brands/:id/pause`
 *    (`minutes` 0 reabre; `partner`, `publicStore`). Loja principal e todas:
 *    `POST /v1/storefront/stores/pause` (`target: 'main' | 'all'`). A pausa da
 *    FILIAL inteira (feita no painel): `PUT /v1/storefront/config/pause`.
 *  - So o iFood ou so a 99Food: `POST/DELETE
 *    /integrations/connections/:publicId/merchant/interruptions`
 *    (`settings.manage` + capacidade `IFOOD_MANAGEMENT_ENABLED`).
 *  - Nao existe pausa sem prazo: o teto do servidor e 7 dias.
 *
 * Sem DOM e sem React: tudo aqui e testavel em `owner-stores-model.test.mjs`.
 */
import { branchClock, branchDateKey, pluralSuffix } from "./owner-today-model.js";

/** Os tres canais, na ordem do cartao. */
export const OWNER_STORE_CHANNELS = Object.freeze(["online", "ifood", "ninetynine"]);

/** A loja principal (pedidos e conexoes sem marca), o mesmo `none` da lente. */
export const OWNER_STORE_MAIN = "none";

/** Teto do servidor para uma pausa (`MAX_PAUSE_MINUTES`): 7 dias. */
export const OWNER_PAUSE_MAX_MINUTES = 10_080;

/** As quatro escolhas da folha; `0` e "Ate eu reabrir" (vai o teto). */
export const OWNER_PAUSE_CHOICES = Object.freeze([30, 60, 120, 0]);

/**
 * O motivo das pausas que o app cria no parceiro. E o MESMO texto-base da
 * pausa explicita da marca no servidor (`BRAND_PAUSE_INTERRUPTION_DESCRIPTION`):
 * reabrir a marca inteira tambem acha e remove a pausa feita por canal.
 */
export const OWNER_PAUSE_DESCRIPTION = "Pausa pelo MaWall";

/** Quanto tempo a tela espera o parceiro confirmar antes de mostrar o que ele diz. */
export const OWNER_UPDATING_MS = 45_000;

const PROVIDER_CHANNEL = Object.freeze({ ifood: "ifood", "ninetynine-food": "ninetynine" });
const PARTNER_STATE = Object.freeze({
  OPEN: "open",
  CLOSED: "closed",
  PAUSED: "paused",
  UNKNOWN: "unknown",
});
const STATE_RANK = Object.freeze({ paused: 4, closed: 3, unknown: 2, open: 1 });
const DAY_MS = 86_400_000;

const futureMs = (value, nowMs) => {
  const ms = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(ms) && ms > nowMs ? ms : null;
};
const laterMs = (a, b) => (a === null ? b : b === null ? a : Math.max(a, b));
const isoOf = (ms) => (ms === null ? null : new Date(ms).toISOString());

/** O canal que uma conexao alimenta (`null` para parceiro que o app nao mostra). */
export function channelOfProvider(provider) {
  return PROVIDER_CHANNEL[provider] ?? null;
}

/* --------------------------------------------------------------- matriz */

function onlineChannel(entry, branchMs, nowMs) {
  // `publicStore.pausedUntil` de cada cartao ja e a pausa que VALE (filial ou
  // marca, a mais tarde); a da marca sozinha vem da lista quando ha lista.
  const cardsMs = entry.cards.reduce(
    (acc, card) => laterMs(acc, futureMs(card?.publicStore?.pausedUntil, nowMs)),
    null,
  );
  let ownMs = entry.listedOwnMs;
  if (ownMs === null && cardsMs !== null && (branchMs === null || cardsMs > branchMs)) {
    ownMs = cardsMs;
  }
  const untilMs = laterMs(ownMs, branchMs);
  if (untilMs === null) {
    return { key: "online", state: "open", until: null, reason: null, connections: [], cause: null, ownUntil: null };
  }
  const cause = ownMs !== null && branchMs !== null ? "both" : ownMs !== null ? "own" : "branch";
  return {
    key: "online",
    state: "paused",
    until: isoOf(untilMs),
    reason: null,
    connections: [],
    cause,
    ownUntil: isoOf(ownMs),
  };
}

function partnerChannel(key, cards, nowMs) {
  const own = cards.filter((card) => channelOfProvider(card?.connection?.provider) === key);
  if (own.length === 0) {
    return { key, state: "missing", until: null, reason: null, connections: [], cause: null, ownUntil: null };
  }
  const connections = own.map((card) => {
    const partner = card.partner ?? {};
    const state = PARTNER_STATE[partner.state] ?? "unknown";
    return {
      publicId: card.connection.publicId,
      provider: card.connection.provider,
      state,
      until: state === "paused" ? isoOf(futureMs(partner.pausedUntil, nowMs)) : null,
      reason: typeof partner.reason === "string" ? partner.reason : null,
    };
  });
  const top = connections.reduce((a, b) => (STATE_RANK[b.state] > STATE_RANK[a.state] ? b : a));
  let until = null;
  if (top.state === "paused") {
    const paused = connections.filter((item) => item.state === "paused");
    // Uma pausa sem fim conhecido vence: a loja fica fechada ate reabrirem.
    until = paused.some((item) => item.until === null)
      ? null
      : isoOf(paused.reduce((acc, item) => laterMs(acc, Date.parse(item.until)), null));
  }
  return { key, state: top.state, until, reason: top.reason, connections, cause: null, ownUntil: null };
}

function storeOf(entry, branchMs, nowMs) {
  return {
    id: entry.id,
    main: entry.main,
    name: entry.name,
    logoUrl: entry.logoUrl,
    channels: [
      onlineChannel(entry, branchMs, nowMs),
      partnerChannel("ifood", entry.cards, nowMs),
      partnerChannel("ninetynine", entry.cards, nowMs),
    ],
  };
}

/**
 * A matriz loja x canal. Uma loja por marca ATIVA (na ordem da lista), as
 * marcas que so aparecem nos cartoes (quem nao tem `branch.manage` nao le a
 * lista) e, por ultimo, a loja principal quando ela existe como loja: ha
 * conexao sem marca, ou a casa nao tem marca nenhuma. A lente recorta.
 *
 * @param {{ overview?: any, brands?: readonly any[] | null, lensBrandId?: string | null, nowMs: number }} input
 */
export function buildStores({ overview, brands, lensBrandId = null, nowMs }) {
  const cards = Array.isArray(overview?.stores) ? overview.stores : [];
  const branchMs = futureMs(overview?.branchPausedUntil, nowMs);
  const listed = (Array.isArray(brands) ? brands : []).filter(
    (brand) => brand?.id && brand.id !== OWNER_STORE_MAIN,
  );
  const inactive = new Set(listed.filter((brand) => brand.isActive === false).map((brand) => brand.id));
  const entries = new Map();
  for (const brand of listed) {
    if (inactive.has(brand.id)) continue;
    entries.set(brand.id, {
      id: brand.id,
      main: false,
      name: brand.name ?? null,
      logoUrl: brand.logoUrl ?? null,
      listedOwnMs: futureMs(brand.publicPausedUntil, nowMs),
      cards: [],
    });
  }
  const mainCards = [];
  for (const card of cards) {
    if (channelOfProvider(card?.connection?.provider) === null) continue;
    const brandId = card.connection.brandId ?? null;
    if (!brandId) {
      mainCards.push(card);
      continue;
    }
    if (inactive.has(brandId)) continue;
    if (!entries.has(brandId)) {
      entries.set(brandId, {
        id: brandId,
        main: false,
        name: card.connection.brandName ?? null,
        logoUrl: null,
        listedOwnMs: null,
        cards: [],
      });
    }
    entries.get(brandId).cards.push(card);
  }
  const stores = [...entries.values()].map((entry) => storeOf(entry, branchMs, nowMs));
  if (mainCards.length > 0 || entries.size === 0 || lensBrandId === OWNER_STORE_MAIN) {
    stores.push(
      storeOf(
        { id: OWNER_STORE_MAIN, main: true, name: null, logoUrl: null, listedOwnMs: null, cards: mainCards },
        branchMs,
        nowMs,
      ),
    );
  }
  return {
    stores: lensBrandId === null || lensBrandId === undefined ? stores : stores.filter((store) => store.id === lensBrandId),
    branchPausedUntil: isoOf(branchMs),
  };
}

/* ---------------------------------------------------------------- horas */

/**
 * "Ate quando", na hora DA FILIAL: hoje so a hora ("21:14"), amanha com a
 * palavra ("amanha, 02:00"), mais longe so a data ("27/11").
 *
 * @param {string | null} iso
 * @param {number} nowMs
 * @param {{ locale: string, timeZone: string }} region
 */
export function untilParts(iso, nowMs, region) {
  const ms = typeof iso === "string" ? Date.parse(iso) : NaN;
  if (!Number.isFinite(ms)) return null;
  const toUtcDay = (key) => {
    const [y, m, d] = key.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  const days = Math.round(
    (toUtcDay(branchDateKey(ms, region.timeZone)) - toUtcDay(branchDateKey(nowMs, region.timeZone))) / DAY_MS,
  );
  const time = branchClock(ms, region);
  const date = new Intl.DateTimeFormat(region.locale, {
    timeZone: region.timeZone,
    day: "2-digit",
    month: "2-digit",
  }).format(new Date(ms));
  return { kind: days <= 0 ? "Today" : days === 1 ? "Tomorrow" : "Date", time, date, days };
}

/* ---------------------------------------------------------------- textos */

/**
 * O que o canal diz, em palavras (a cor so acompanha).
 *
 * @returns {{ key: string, params: Record<string, string>, tone: "ok" | "wait" | "off" | "unknown" | "none" }}
 */
export function channelLabel(channel, nowMs, region) {
  if (channel.updating) return { key: "owner.stores.channel.updating", params: {}, tone: "wait" };
  if (channel.state === "open") return { key: "owner.stores.channel.open", params: {}, tone: "ok" };
  if (channel.state === "closed") return { key: "owner.stores.channel.closed", params: {}, tone: "off" };
  if (channel.state === "unknown") return { key: "owner.stores.channel.unknown", params: {}, tone: "unknown" };
  if (channel.state === "missing") return { key: "owner.stores.channel.missing", params: {}, tone: "none" };
  const parts = untilParts(channel.until, nowMs, region);
  if (!parts) return { key: "owner.stores.channel.paused", params: {}, tone: "wait" };
  return { key: `owner.stores.channel.until${parts.kind}`, params: { time: parts.time, date: parts.date }, tone: "wait" };
}

/** Pausa de 6 dias ou mais: foi o "Ate eu reabrir" (o teto de 7 dias). */
const UNTIL_REOPEN_MS = 6 * DAY_MS;

/**
 * A linha curta do cartao, que cabe numa linha a 360 px.
 *
 * @returns {{ key: string, params: Record<string, string | number>, tone: "ok" | "wait" | "off" | "unknown" }}
 */
export function storeLine(store, nowMs, region) {
  const connected = store.channels.filter((channel) => channel.state !== "missing");
  if (connected.some((channel) => channel.updating)) {
    return { key: "owner.stores.line.updating", params: {}, tone: "wait" };
  }
  const off = connected.filter((channel) => channel.state !== "open");
  if (off.length === 0) {
    return connected.length <= 1
      ? { key: "owner.stores.line.openOnline", params: {}, tone: "ok" }
      : { key: "owner.stores.line.openAll", params: { n: connected.length }, tone: "ok" };
  }
  const every = (state) => off.every((channel) => channel.state === state);
  if (off.length === connected.length && every("paused")) {
    // A loja inteira em pausa: vale a hora da loja online (a pausa do dono).
    const online = off.find((channel) => channel.key === "online");
    const reference =
      online?.until ??
      off.reduce((acc, channel) => (channel.until && (!acc || channel.until > acc) ? channel.until : acc), null);
    const parts = untilParts(reference, nowMs, region);
    if (!parts || Date.parse(reference) - nowMs >= UNTIL_REOPEN_MS) {
      return { key: "owner.stores.line.pausedByYou", params: {}, tone: "wait" };
    }
    return { key: `owner.stores.line.pausedUntil${parts.kind}`, params: { time: parts.time, date: parts.date }, tone: "wait" };
  }
  const n = off.length;
  const suffix = pluralSuffix(n);
  if (every("paused")) return { key: `owner.stores.line.paused${suffix}`, params: { n }, tone: "wait" };
  if (every("closed")) return { key: `owner.stores.line.closed${suffix}`, params: { n }, tone: "off" };
  if (every("unknown")) return { key: `owner.stores.line.unknown${suffix}`, params: { n }, tone: "unknown" };
  return {
    key: "owner.stores.line.stopped",
    params: { n },
    tone: off.some((channel) => channel.state === "closed") ? "off" : "wait",
  };
}

/** O motivo que o servidor deu, em palavras (codigo cru quando nao se conhece). */
export function reasonKey(reason) {
  const known = {
    CLOSED: "owner.stores.reason.closed",
    ERROR: "owner.stores.reason.error",
    WARNING: "owner.stores.reason.warning",
    CONNECTION_NOT_LIVE: "owner.stores.reason.notLive",
    INTEGRATIONS_UNAVAILABLE: "owner.stores.reason.unavailable",
    ADAPTER_UNSUPPORTED: "owner.stores.reason.unavailable",
    MERCHANT_STATUS_EMPTY: "owner.stores.reason.empty",
  };
  if (!reason) return { key: "owner.stores.reason.none", params: {} };
  return known[reason]
    ? { key: known[reason], params: {} }
    : { key: "owner.stores.reason.code", params: { code: String(reason).slice(0, 60) } };
}

/* ----------------------------------------------------------- permissoes */

/**
 * O que a pessoa pode fazer. `manage` (`branch.manage`) pausa a marca, a loja
 * online, a principal e todas; `channels` (`settings.manage` + capacidade do
 * iFood) pausa so o iFood ou so a 99Food.
 *
 * @param {{ storesManage?: boolean, channelManage?: boolean }} can
 * @param {boolean} ifoodManagement
 */
export function storesPermissions(can, ifoodManagement) {
  const manage = can?.storesManage === true;
  const channelPermission = can?.channelManage === true;
  const capability = ifoodManagement === true;
  return { manage, channels: channelPermission && capability, channelPermission, capability };
}

/** A linha discreta que diz por que algo nao tem botao (ou a dica de uso). */
export function permissionNote(permissions) {
  if (!permissions.manage) return "owner.stores.note.readOnly";
  if (!permissions.channelPermission) return "owner.stores.note.noChannelPermission";
  if (!permissions.capability) return "owner.stores.note.noCapability";
  return "owner.stores.note.hint";
}

/* --------------------------------------------------------------- acoes */

const findChannel = (store, key) => store.channels.find((channel) => channel.key === key);
const partnersOf = (store) => store.channels.filter((channel) => channel.key !== "online");

/**
 * O que o toque num canal faz.
 *
 * - aberto: pausar SO ele; parado por nos: reabrir SO ele;
 * - fechado pelo parceiro ou sem resposta: folha que conta a verdade, sem botao;
 * - nao conectado ou atualizando: nada (nem e botao);
 * - sem a permissao do canal: nada (so leitura).
 * Na loja principal a loja online nao tem rota propria quando ha parceiro sem
 * marca: o toque oferece a loja principal INTEIRA, e a folha diz isso.
 *
 * @returns {{ kind: "pause" | "reopen" | "info" | "none", target: any, note?: string }}
 */
export function channelTap(store, channelKey, permissions) {
  const channel = findChannel(store, channelKey);
  const none = { kind: "none", target: null };
  // Sem `branch.manage` a aba inteira e so leitura: nem a folha de motivo abre.
  if (!permissions.manage || !channel || channel.updating || channel.state === "missing") return none;
  const target = { scope: "channel", storeId: store.id, channel: channelKey };
  if (channel.state === "closed" || channel.state === "unknown") return { kind: "info", target };
  if (channelKey === "online") {
    if (store.main) {
      const partners = partnersOf(store).filter((item) => item.state !== "missing");
      if (channel.state === "open" && partners.length > 0) {
        return { kind: "pause", target: { scope: "store", storeId: store.id }, note: "mainOnline" };
      }
      if (channel.state === "paused" && partners.some((item) => item.state === "paused")) {
        return { kind: "reopen", target: { scope: "store", storeId: store.id }, note: "mainOnline" };
      }
    }
    return { kind: channel.state === "open" ? "pause" : "reopen", target };
  }
  if (!permissions.channels) return none;
  return { kind: channel.state === "open" ? "pause" : "reopen", target };
}

/**
 * O botao do cartao. Tudo aberto: "Pausar" (a loja inteira). Um canal parado
 * por nos: "Reabrir" SO ele. Mais de um: "Reabrir" a loja inteira. So fechado
 * pelo parceiro: "Pausar" o resto, nunca um "Reabrir" que nao reabre.
 */
export function storeButton(store, permissions) {
  if (!permissions.manage) return null;
  const connected = store.channels.filter((channel) => channel.state !== "missing");
  if (connected.some((channel) => channel.updating)) return null;
  const off = connected.filter((channel) => channel.state !== "open");
  const paused = connected.filter((channel) => channel.state === "paused");
  if (paused.length === 0) {
    return connected.some((channel) => channel.state === "open")
      ? { kind: "pause", target: { scope: "store", storeId: store.id } }
      : null;
  }
  if (off.length === 1) {
    const tap = channelTap(store, paused[0].key, permissions);
    if (tap.kind === "reopen") return tap;
  }
  return { kind: "reopen", target: { scope: "store", storeId: store.id } };
}

/**
 * O botao de baixo: "Pausar todas as lojas" enquanto houver canal aberto, senao
 * "Reabrir todas". Com uma marca na lente vale so a loja dela ("a loja inteira").
 */
export function allButton(stores, permissions, lensBrandId) {
  if (!permissions.manage || stores.length === 0) return null;
  if (stores.some((store) => store.channels.some((channel) => channel.updating))) return null;
  const target =
    lensBrandId === null || lensBrandId === undefined
      ? { scope: "all" }
      : { scope: "store", storeId: stores[0].id };
  const anyOpen = stores.some((store) => store.channels.some((channel) => channel.state === "open"));
  if (anyOpen) return { kind: "pause", target };
  const anyPaused = stores.some((store) => store.channels.some((channel) => channel.state === "paused"));
  return anyPaused ? { kind: "reopen", target } : null;
}

/* ---------------------------------------------------------------- planos */

/** Minutos que vao no corpo: "Ate eu reabrir" (`0`) manda o teto de 7 dias. */
export function pauseMinutes(choice) {
  return choice > 0 ? Math.min(choice, OWNER_PAUSE_MAX_MINUTES) : OWNER_PAUSE_MAX_MINUTES;
}

const storesOfTarget = (target, stores) =>
  target.scope === "all" ? stores : stores.filter((store) => store.id === target.storeId);

const create = (connection, minutes) => ({
  kind: "createInterruption",
  publicId: connection.publicId,
  body: { description: OWNER_PAUSE_DESCRIPTION, minutes },
});
const clear = (connection) => ({ kind: "clearInterruptions", publicId: connection.publicId });

/** Pausa do iFood que acaba ANTES da nova ordem: a nova sobrescreve. */
const shorterThan = (connection, endMs) =>
  connection.state === "paused" &&
  channelOfProvider(connection.provider) === "ifood" &&
  connection.until !== null &&
  Date.parse(connection.until) < endMs;

const partnerConnections = (store) => partnersOf(store).flatMap((channel) => channel.connections);

/**
 * Os pedidos de uma PAUSA, na ordem. Regras:
 *  - nunca mexe no que o parceiro FECHOU (quando da para escolher: com a
 *    permissao do canal, a marca vai com `partner:false` e cada canal aberto
 *    ganha a pausa dele);
 *  - pausa do iFood mais curta que a nova e trocada pela nova (apaga e cria);
 *  - 99Food ja pausada fica como esta (ela nao tem prazo).
 * Sem a permissao do canal a rota da marca/todas pausa os parceiros sozinha
 * (o servidor nao tem como pular a loja fechada: limite declarado).
 *
 * @param {any} target `{scope:'channel', storeId, channel}` | `{scope:'store', storeId}` | `{scope:'all'}`
 * @param {number} minutes os minutos que vao no corpo (1..10080)
 */
export function planPause(target, minutes, stores, permissions, nowMs) {
  const endMs = nowMs + minutes * 60_000;
  if (target.scope === "channel") {
    const store = stores.find((item) => item.id === target.storeId);
    if (!store) return [];
    if (target.channel === "online") {
      return store.main
        ? [{ kind: "storesPause", body: { minutes, target: "main", publicStore: true } }]
        : [{ kind: "brandPause", brandId: store.id, body: { minutes, partner: false, publicStore: true } }];
    }
    const channel = findChannel(store, target.channel);
    return (channel?.connections ?? [])
      .filter((connection) => connection.state === "open" || connection.state === "unknown")
      .map((connection) => create(connection, minutes));
  }
  const steps = [];
  if (target.scope === "all") {
    steps.push({ kind: "storesPause", body: { minutes, target: "all", publicStore: true } });
    if (permissions.channels) {
      for (const connection of stores.flatMap(partnerConnections)) {
        if (shorterThan(connection, endMs)) steps.push(clear(connection), create(connection, minutes));
      }
    }
    return steps;
  }
  const store = stores.find((item) => item.id === target.storeId);
  if (!store) return [];
  const connections = partnerConnections(store);
  if (store.main) {
    steps.push({ kind: "storesPause", body: { minutes, target: "main", publicStore: true } });
    if (permissions.channels) {
      for (const connection of connections) {
        if (shorterThan(connection, endMs)) steps.push(clear(connection), create(connection, minutes));
      }
    }
    return steps;
  }
  const choose =
    permissions.channels &&
    connections.some((connection) => connection.state === "closed" || shorterThan(connection, endMs));
  if (!choose) {
    return [{ kind: "brandPause", brandId: store.id, body: { minutes, partner: true, publicStore: true } }];
  }
  steps.push({ kind: "brandPause", brandId: store.id, body: { minutes, partner: false, publicStore: true } });
  for (const connection of connections) {
    if (connection.state === "open" || connection.state === "unknown") steps.push(create(connection, minutes));
    else if (shorterThan(connection, endMs)) steps.push(clear(connection), create(connection, minutes));
  }
  return steps;
}

/**
 * Os pedidos de um REABRIR. A pausa da filial inteira (feita no painel) so sai
 * por `PUT /config/pause`; com a permissao do canal, o que segue pausado por
 * outra pausa (feita no app do parceiro) tambem sai, canal por canal.
 */
export function planReopen(target, stores, permissions, branchPausedUntil = null) {
  const steps = [];
  const branch = { kind: "branchPause", body: { minutes: 0 } };
  const pausedConnections = (store) =>
    partnerConnections(store).filter((connection) => connection.state === "paused");
  if (target.scope === "channel") {
    const store = stores.find((item) => item.id === target.storeId);
    if (!store) return [];
    const channel = findChannel(store, target.channel);
    if (!channel) return [];
    if (target.channel === "online") {
      if (channel.cause === "branch" || channel.cause === "both") steps.push(branch);
      if (channel.cause !== "branch") {
        steps.push(
          store.main
            ? { kind: "storesPause", body: { minutes: 0, target: "main", publicStore: true } }
            : { kind: "brandPause", brandId: store.id, body: { minutes: 0, partner: false, publicStore: true } },
        );
      }
      return steps;
    }
    return channel.connections.filter((connection) => connection.state === "paused").map(clear);
  }
  if (target.scope === "all") {
    steps.push({ kind: "storesPause", body: { minutes: 0, target: "all", publicStore: true } });
    if (branchPausedUntil) steps.push(branch);
    if (permissions.channels) steps.push(...stores.flatMap(pausedConnections).map(clear));
    return steps;
  }
  const store = stores.find((item) => item.id === target.storeId);
  if (!store) return [];
  const online = findChannel(store, "online");
  if (store.main) {
    steps.push({ kind: "storesPause", body: { minutes: 0, target: "main", publicStore: true } });
  } else {
    steps.push({
      kind: "brandPause",
      brandId: store.id,
      body: { minutes: 0, partner: !permissions.channels, publicStore: true },
    });
  }
  if (online?.cause === "branch" || online?.cause === "both") steps.push(branch);
  if (permissions.channels) steps.push(...pausedConnections(store).map(clear));
  return steps;
}

/**
 * A rota e a permissao de cada passo (o que a sonda confere em `requests`).
 *
 * @returns {{ method: string, path: string, body?: any, permission: string }}
 */
export function stepRequest(step) {
  const merchant = (publicId) => `/integrations/connections/${encodeURIComponent(publicId)}/merchant/interruptions`;
  switch (step.kind) {
    case "brandPause":
      return {
        method: "POST",
        path: `/v1/storefront/brands/${encodeURIComponent(step.brandId)}/pause`,
        body: step.body,
        permission: "branch.manage",
      };
    case "storesPause":
      return { method: "POST", path: "/v1/storefront/stores/pause", body: step.body, permission: "branch.manage" };
    case "branchPause":
      return { method: "PUT", path: "/v1/storefront/config/pause", body: step.body, permission: "branch.manage" };
    case "createInterruption":
      return { method: "POST", path: merchant(step.publicId), body: step.body, permission: "settings.manage" };
    case "clearInterruptions":
      // Le as pausas vivas e apaga uma por uma (`DELETE .../:id`).
      return { method: "DELETE", path: merchant(step.publicId), permission: "settings.manage" };
    default:
      throw new Error(`passo desconhecido: ${step.kind}`);
  }
}

/**
 * A chave de cada pedido de uma INTENCAO: a mesma em toda nova tentativa
 * (`<intencao>.<passo>[.<pausa>]`), dentro do formato do servidor.
 */
export function stepKey(intent, index, suffix = "") {
  const raw = `${intent}.${index}${suffix ? `.${suffix}` : ""}`;
  return raw.replace(/[^A-Za-z0-9._:-]/g, "_").slice(0, 200);
}

/** A pausa inclui a 99Food (que nao aceita prazo)? */
export function pauseTouchesNinetyNine(target, stores) {
  if (target.scope === "channel") {
    if (target.channel !== "ninetynine") return false;
  }
  return storesOfTarget(target, stores).some((store) => {
    const channel = findChannel(store, "ninetynine");
    return channel && (channel.state === "open" || channel.state === "unknown");
  });
}

/** Algum canal fechado PELO PARCEIRO fica de fora do reabrir? */
export function reopenLeavesClosed(target, stores) {
  if (target.scope === "channel") return false;
  return storesOfTarget(target, stores).some((store) =>
    store.channels.some((channel) => channel.state === "closed"),
  );
}

/* ------------------------------------------------------ depois de escrever */

/**
 * Os canais que a tela espera ver mudar. O servidor guarda o estado do
 * parceiro num cache curto e a lista do iFood demora segundos a mostrar a
 * pausa nova: ate o estado bater (ou o prazo vencer) o canal diz "Atualizando".
 */
export function expectationsFor(target, action, stores, nowMs) {
  const deadline = nowMs + OWNER_UPDATING_MS;
  const want = action === "pause" ? "paused" : "open";
  const from = action === "pause" ? ["open", "unknown"] : ["paused"];
  const list = [];
  for (const store of storesOfTarget(target, stores)) {
    for (const channel of store.channels) {
      if (target.scope === "channel" && channel.key !== target.channel) continue;
      if (!from.includes(channel.state)) continue;
      list.push({ storeId: store.id, channel: channel.key, want, deadline });
    }
  }
  return list;
}

/**
 * O que a resposta diz que NAO aconteceu: a marca que falhou inteira (no
 * "pausar todas") e cada loja do parceiro que nao fechou/reabriu. E o que
 * segue pausado por uma pausa que nao e nossa, ao reabrir.
 */
export function readOutcome(step, response) {
  const failures = [];
  const heldByOther = [];
  const rows = (storeId, list, reopening) => {
    for (const row of Array.isArray(list) ? list : []) {
      const channel = channelOfProvider(row?.provider);
      if (row?.done === false) {
        failures.push({ storeId, channel, message: typeof row.error === "string" ? row.error : null });
      } else if (reopening && row?.pausedByOther) {
        heldByOther.push({ storeId, channel });
      }
    }
  };
  const reopening = step?.body?.minutes === 0;
  if (step?.kind === "brandPause") rows(step.brandId, response?.partnerStores, reopening);
  if (step?.kind === "storesPause") {
    for (const store of Array.isArray(response?.stores) ? response.stores : []) {
      const storeId = store?.brandId ?? OWNER_STORE_MAIN;
      if (store?.error) {
        failures.push({ storeId, channel: null, name: store.name ?? null, message: String(store.error) });
      }
      rows(storeId, store?.partnerStores, reopening);
    }
  }
  return { failures, heldByOther };
}

/** Tira das expectativas o que falhou ou segue preso por pausa de fora. */
export function dropExpectations(expectations, outcome) {
  const blocked = [...outcome.failures, ...outcome.heldByOther];
  return expectations.filter(
    (item) =>
      !blocked.some(
        (row) => row.storeId === item.storeId && (row.channel === null || row.channel === item.channel),
      ),
  );
}

/**
 * Junta o que o servidor diz com o que a tela espera: canal que ainda nao
 * mudou (e o prazo nao venceu) fica "Atualizando". Devolve as lojas marcadas e
 * as expectativas que seguem pendentes.
 */
export function applyExpectations(stores, expectations, nowMs) {
  const pending = [];
  const marked = stores.map((store) => ({
    ...store,
    channels: store.channels.map((channel) => {
      const wanted = expectations.find(
        (item) => item.storeId === store.id && item.channel === channel.key,
      );
      if (!wanted || wanted.deadline <= nowMs || channel.state === wanted.want) return channel;
      pending.push(wanted);
      return { ...channel, updating: true };
    }),
  }));
  return { stores: marked, pending };
}

/* ---------------------------------------------------------------- falhas */

/**
 * A falha em uma palavra, para a frase curta no proprio botao.
 *
 * @returns {"forbidden" | "conflict" | "brandOffline" | "unconfirmed" | "overlap" | "rateLimit" | "partnerRate" | "network" | "other"}
 */
export function errorKind(error) {
  const status = typeof error?.status === "number" ? error.status : null;
  const payload = error?.payload && typeof error.payload === "object" ? error.payload : null;
  const code = typeof payload?.code === "string" ? payload.code : null;
  if (error?.kind === "network" || error?.kind === "timeout" || status === 0 || (status === null && error instanceof TypeError)) {
    return "network";
  }
  if (status === 403) return "forbidden";
  if (status === 429) return "rateLimit";
  if (code === "NINETYNINE_FOOD_RATE_LIMIT") return "partnerRate";
  if (status === 409) {
    if (code === "BRAND_OFFLINE" || code === "BRAND_BACK_ONLINE") return "brandOffline";
    if (code === "CHANNEL_MERCHANT_PAUSE_UNCONFIRMED") return "unconfirmed";
    if (code === "IFOOD_INTERRUPTION_OVERLAP") return "overlap";
    return "conflict";
  }
  return "other";
}
