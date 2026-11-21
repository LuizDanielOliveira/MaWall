/**
 * A area AVISOS do app do dono, em contas puras.
 *
 * Tudo o que a folha de avisos decide (o que e "aberto", o que entra em cada
 * filtro, a ordem, o "ha N min", a marca ou "Toda a casa", quem esta cuidando,
 * que fatos do servidor viram linha na tela) mora aqui, sem React e sem rede.
 *
 * A REGRA DO "ABERTO" (uma so, nos tres lugares que contam: o sino, o "E mais
 * N avisos abertos" da aba Hoje e o filtro "Abertos"): aberto e todo aviso
 * ATIVO, `OPEN` ou `ACKNOWLEDGED` ("alguem esta cuidando"). E a mesma regra do
 * servidor: `GET /operational-alerts` sem `status` devolve exatamente esses, e
 * `summary.totalOpen` conta os mesmos. Assumir um aviso nao o fecha: ele so
 * sai da lista quando a causa acaba (o motor resolve sozinho).
 */

import { branchClock, branchDateKey } from "./owner-today-model.js";

/** `?aviso=todos` = a lista; qualquer outro valor e o id de um aviso. */
export const OWNER_ALERTS_LIST = "todos";

export const OWNER_ALERT_FILTERS = Object.freeze(["open", "critical", "resolved"]);

const ACTIVE_STATUSES = Object.freeze(["OPEN", "ACKNOWLEDGED"]);
const SEVERITY_RANK = Object.freeze({ CRITICAL: 0, WARNING: 1, INFO: 2 });

const time = (value) => {
  const parsed = Date.parse(value ?? "");
  return Number.isFinite(parsed) ? parsed : 0;
};

/** Aviso ativo: aberto ou assumido. Sem `status` (servidor antigo) vale como aberto. */
export function isActiveAlert(alert) {
  if (!alert) return false;
  return !alert.status || ACTIVE_STATUSES.includes(alert.status);
}

/** A marca do aviso (so os tipos novos levam `metadata.brandId`); sem ela, "Toda a casa". */
export function alertBrandOf(alert) {
  const value = alert?.metadata?.brandId;
  return typeof value === "string" && value ? value : null;
}

/**
 * O aviso entra com esta lente? `null` = todas as marcas (entra tudo). Com uma
 * marca (ou a loja principal, `"none"`), entram os dela e os sem marca, que
 * valem para a casa inteira.
 */
export function alertInLens(alert, lensBrandId) {
  if (lensBrandId === null || lensBrandId === undefined) return true;
  const brand = alertBrandOf(alert);
  return brand === null || brand === lensBrandId;
}

/** Critico primeiro, depois o mais recente; empate pelo id (ordem estavel). */
export function sortAlerts(alerts) {
  const rank = (alert) => SEVERITY_RANK[alert?.severity] ?? 3;
  return [...(Array.isArray(alerts) ? alerts : [])].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      time(b.createdAt) - time(a.createdAt) ||
      String(a.id).localeCompare(String(b.id)),
  );
}

/**
 * Os avisos ATIVOS da lente, na ordem da tela. E o numero do sino, o da aba
 * Hoje (`length - 1` depois do primeiro) e o do filtro "Abertos".
 */
export function openAlertsInLens(alerts, lensBrandId) {
  const list = (Array.isArray(alerts) ? alerts : []).filter(
    (alert) => isActiveAlert(alert) && alertInLens(alert, lensBrandId),
  );
  return sortAlerts(list);
}

/** Quantos avisos abertos (a mesma regra da lista). */
export function countOpenAlerts(alerts, lensBrandId) {
  return openAlertsInLens(alerts, lensBrandId).length;
}

/**
 * Os resolvidos de HOJE (dia da filial), o mais recente primeiro. Um aviso
 * resolvido ontem as 23:59 da filial nao entra, mesmo que no aparelho (outro
 * fuso) ja seja "hoje".
 *
 * @param {readonly any[]} alerts  `GET /operational-alerts?status=RESOLVED`
 * @param {{ lensBrandId: string | null, now: number | Date, timeZone: string }} options
 */
export function resolvedTodayInLens(alerts, { lensBrandId, now, timeZone }) {
  const today = branchDateKey(now, timeZone);
  return (Array.isArray(alerts) ? alerts : [])
    .filter(
      (alert) =>
        alert &&
        alert.status === "RESOLVED" &&
        time(alert.resolvedAt) > 0 &&
        branchDateKey(time(alert.resolvedAt), timeZone) === today &&
        alertInLens(alert, lensBrandId),
    )
    .sort(
      (a, b) =>
        time(b.resolvedAt) - time(a.resolvedAt) || String(a.id).localeCompare(String(b.id)),
    );
}

/**
 * As tres listas da folha e as contagens dos tres botoes do seletor.
 *
 * @param {{ active: readonly any[] | undefined, resolved: readonly any[] | undefined,
 *           lensBrandId: string | null, now: number | Date, timeZone: string }} input
 */
export function alertBuckets({ active, resolved, lensBrandId, now, timeZone }) {
  const open = openAlertsInLens(active, lensBrandId);
  const critical = open.filter((alert) => alert.severity === "CRITICAL");
  const done = resolvedTodayInLens(resolved, { lensBrandId, now, timeZone });
  return {
    open,
    critical,
    resolved: done,
    counts: { open: open.length, critical: critical.length, resolved: done.length },
  };
}

/**
 * "agora", "ha 1 min", "ha 2 h", "ha 3 dias": a chave do catalogo e o numero.
 * Relogio do aparelho adiantado (aviso "no futuro") vale como agora.
 */
export function alertAge(createdAt, now) {
  // Data ilegivel nao vira "ha 20 mil dias": a tela simplesmente nao mostra tempo.
  if (time(createdAt) <= 0) return { key: "unknown", count: 0 };
  const minutes = Math.floor((Number(new Date(now)) - time(createdAt)) / 60_000);
  if (!Number.isFinite(minutes) || minutes < 1) return { key: "now", count: 0 };
  if (minutes < 60) return { key: "minutes", count: minutes };
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return { key: "hours", count: hours };
  return { key: "days", count: Math.floor(hours / 24) };
}

/** "20:14" na hora da filial (a hora em que o aviso fechou, ou foi assumido). */
export function alertClock(instant, region) {
  return time(instant) > 0 ? branchClock(time(instant), region) : null;
}

/**
 * A marca do aviso pelo nome (a da lista da lente), ou `null` para a tela
 * escrever "Toda a casa". Marca que a lista nao conhece tambem vira `null`:
 * o app nunca mostra um id cru.
 */
export function alertScopeName(alert, brands) {
  const brandId = alertBrandOf(alert);
  if (!brandId) return null;
  const brand = (Array.isArray(brands) ? brands : []).find((item) => item?.id === brandId);
  return brand?.name ?? null;
}

/**
 * Quem esta cuidando do aviso. `null` = ninguem (aviso aberto).
 *
 * @param {any} alert
 * @param {string} userId  quem esta com o app aberto
 * @param {readonly { id: string, name: string }[]} [people]  nomes (so com `alert.manage`)
 */
export function alertCare(alert, userId, people = []) {
  if (!alert || alert.status !== "ACKNOWLEDGED") return null;
  const by = typeof alert.acknowledgedBy === "string" ? alert.acknowledgedBy : null;
  const mine = by !== null && by === userId;
  const person = mine ? null : (Array.isArray(people) ? people : []).find((item) => item?.id === by);
  return { mine, name: person?.name ?? null, at: alert.acknowledgedAt ?? null };
}

/** O aviso como fica na tela logo depois de "Estou cuidando" dar certo. */
export function acknowledgedLocally(alert, userId, at) {
  return {
    ...alert,
    status: "ACKNOWLEDGED",
    acknowledgedBy: userId,
    acknowledgedAt: new Date(at).toISOString(),
  };
}

/**
 * O texto do cartao: a PRIMEIRA FRASE da mensagem do servidor (a inteira fica
 * no detalhe). As mensagens reais vao de 40 a 300 letras; com a frase inteira,
 * um aviso de 300 letras esticaria todos os cartoes da lista (eles tem a
 * mesma altura). Nada de reticencias: a frase sai inteira, e e frase.
 */
export function alertCardText(message) {
  const text = String(message ?? "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  const pattern = /[.!?](?=\s+[A-ZÀ-ÚÇ0-9"“])/g;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    const end = match.index + 1;
    // Frase curtinha demais ("Ok.") nao diz nada: segue ate a proxima.
    if (end >= 24) return text.slice(0, end);
  }
  return text;
}

/**
 * Pode ligar ao produto com seguranca? So quando o aviso aponta para um
 * produto (`entity: "Product"`) e esse id existe no cardapio carregado. Nome
 * parecido nunca liga: foto errada e pior que icone.
 */
export function alertProduct(alert, products) {
  if (!alert || alert.entity !== "Product" || typeof alert.entityId !== "string") return null;
  const product = (Array.isArray(products) ? products : []).find((item) => item?.id === alert.entityId);
  return product && typeof product.imageUrl === "string" && product.imageUrl ? product : null;
}

/*
 * OS FATOS DO DETALHE, so os que o servidor manda (`GET /operational-alerts/
 * :id/context` -> `details`, que muda de forma por tipo de aviso). Cada chave
 * conhecida vira uma linha com rotulo do catalogo; chave desconhecida, nula ou
 * vazia nao aparece. Nada e inventado nem calculado aqui.
 */
const FACTS = Object.freeze([
  ["orderCode", "text", "order"],
  ["station", "text", "station"],
  ["elapsedMinutes", "minutes", "elapsed"],
  ["thresholdMinutes", "minutes", "threshold"],
  ["occupiedMinutes", "minutes", "occupied"],
  ["ingredient", "text", "ingredient"],
  ["current", "stock", "current"],
  ["minimum", "stock", "minimum"],
  ["reservation", "text", "reservation"],
  ["startsAt", "clock", "startsAt"],
  ["customer", "text", "customer"],
  ["waitedMinutes", "minutes", "waited"],
  ["quotedMinutes", "minutes", "quoted"],
  ["cashRegister", "text", "cashRegister"],
  ["differenceCents", "money", "difference"],
  ["amountCents", "money", "amount"],
  ["attempts", "count", "attempts"],
  ["deadlineAt", "clock", "deadline"],
  ["lastBeatAt", "clock", "lastBeat"],
]);

/**
 * @param {Record<string, unknown> | null | undefined} details
 * @returns {{ key: string, kind: "text"|"minutes"|"stock"|"clock"|"money"|"count", value: string|number, unit: string|null }[]}
 */
export function alertFacts(details) {
  if (!details || typeof details !== "object") return [];
  const unit = typeof details.unit === "string" && details.unit.trim() ? details.unit.trim() : null;
  const facts = [];
  for (const [field, kind, key] of FACTS) {
    const value = details[field];
    if (value === null || value === undefined) continue;
    if (kind === "text") {
      if (typeof value !== "string" || !value.trim()) continue;
      facts.push({ key, kind, value: value.trim(), unit: null });
    } else if (kind === "clock") {
      if (time(value) <= 0) continue;
      facts.push({ key, kind, value: String(value), unit: null });
    } else {
      if (typeof value !== "number" || !Number.isFinite(value)) continue;
      // "Esperando ha 0 min" nao e fato: e falta de dado.
      if (kind === "minutes" && value <= 0) continue;
      facts.push({ key, kind, value, unit: kind === "stock" ? unit : null });
    }
  }
  return facts;
}

/**
 * O que a falha de "Estou cuidando" diz, pelo status HTTP. 0 = rede.
 * `closed`: o servidor diz que o aviso ja foi encerrado (400) ou sumiu (404).
 */
export function acknowledgeFailure(status) {
  if (status === 0) return "network";
  if (status === 403) return "forbidden";
  if (status === 409) return "conflict";
  if (status === 400 || status === 404) return "closed";
  return "generic";
}

/*
 * "iFood DA <MARCA> FECHOU" (`PARTNER_STORE_CLOSED`, servidor S2). Um aviso por
 * CONEXAO, CRITICAL, com `metadata { brandId, provider, publicId, state,
 * reason, pausedUntil }` (`alerts-engine.service.ts`, `checkPartnerStoreClosed`).
 * O servidor fecha o aviso sozinho quando a leitura seguinte ve a loja aberta;
 * a leitura no parceiro e espacada (ate uns 5 minutos por loja). A tela nunca
 * diz "resolvido" antes dele.
 */
export const PARTNER_STORE_CLOSED = "PARTNER_STORE_CLOSED";

const PARTNER_CHANNELS = Object.freeze({ ifood: "ifood", "ninetynine-food": "food99" });

/** E o aviso de loja do parceiro fechada? */
export function isPartnerStoreAlert(alert) {
  return alert?.type === PARTNER_STORE_CLOSED;
}

/**
 * O que a tela mostra do aviso de loja do parceiro, so com o que veio. Nada
 * vira "undefined": metadado ausente, de tipo errado ou vazio vira `null`, e a
 * tela simplesmente nao desenha a linha.
 *
 * @param {any} alert
 * @param {readonly { id: string, name: string, logoUrl?: string | null }[] | null | undefined} brands
 * @returns {null | {
 *   state: "CLOSED" | "PAUSED" | null,
 *   channel: "ifood" | "food99" | null,
 *   brandId: string | null,
 *   brand: { id: string, name: string, logoUrl: string | null } | null,
 *   mainStore: boolean,
 *   reason: string | null,
 *   pausedUntil: string | null,
 * }}
 */
export function partnerStoreFacts(alert, brands) {
  if (!isPartnerStoreAlert(alert)) return null;
  const meta = alert.metadata && typeof alert.metadata === "object" ? alert.metadata : {};
  const state = meta.state === "PAUSED" || meta.state === "CLOSED" ? meta.state : null;
  const channel = typeof meta.provider === "string" ? (PARTNER_CHANNELS[meta.provider] ?? null) : null;
  const brandId = alertBrandOf(alert);
  const found = brandId
    ? (Array.isArray(brands) ? brands : []).find((item) => item?.id === brandId && typeof item.name === "string")
    : null;
  const brand = found ? { id: found.id, name: found.name, logoUrl: found.logoUrl ?? null } : null;
  const reason =
    typeof meta.reason === "string" && meta.reason.trim() ? meta.reason.replace(/\s+/g, " ").trim() : null;
  // O fim da pausa so faz sentido em PAUSED, e so com data legivel.
  const pausedUntil = state === "PAUSED" && time(meta.pausedUntil) > 0 ? String(meta.pausedUntil) : null;
  // Loja principal so quando o servidor DISSE que a conexao nao tem marca
  // (`brandId: null`); metadado ausente nao e prova de nada.
  const mainStore = Object.prototype.hasOwnProperty.call(meta, "brandId") && meta.brandId === null;
  return { state, channel, brandId, brand, mainStore, reason, pausedUntil };
}

/**
 * O paragrafo do topo do detalhe da loja do parceiro. Quando o cartao ja mostra
 * o motivo (`metadata.reason`) e o estado e conhecido, a `message` do servidor
 * repetiria o motivo: a tela usa um texto curto proprio por estado (a chave
 * devolvida, `"CLOSED"` ou `"PAUSED"`). Sem motivo, ou com metadado
 * incompleto, `null`: vale a `message` do servidor inteira, como sempre. Nunca
 * recorta a frase do servidor.
 *
 * @param {any} alert
 * @returns {"CLOSED" | "PAUSED" | null}
 */
export function partnerStoreLead(alert) {
  const facts = partnerStoreFacts(alert, []);
  if (!facts || !facts.reason || !facts.state) return null;
  return facts.state;
}

/**
 * "ate 15:30" (hoje, na hora da FILIAL) ou "ate 21/11, 15:30" (outro dia).
 * Pausa que ja passou nao vira promessa: `null` (o aviso fecha na proxima
 * leitura).
 *
 * @param {string | null | undefined} iso
 * @param {{ locale: string, timeZone: string }} region
 * @param {number | Date} now
 * @returns {null | { sameDay: boolean, time: string, date: string }}
 */
export function partnerPauseUntil(iso, region, now) {
  const at = time(iso);
  if (at <= 0 || at <= Number(new Date(now))) return null;
  const clock = branchClock(at, region);
  const date = new Intl.DateTimeFormat(region.locale, {
    timeZone: region.timeZone,
    day: "2-digit",
    month: "2-digit",
  }).format(at);
  const sameDay = branchDateKey(at, region.timeZone) === branchDateKey(now, region.timeZone);
  return { sameDay, time: clock, date };
}

/**
 * O "Ver em Lojas" do aviso de loja do parceiro: so para quem ve a aba Lojas
 * (`settings.view`), e a lente vai para a marca do aviso quando a pessoa pode
 * escolher e a marca e uma das opcoes (a aba Lojas mostra a marca da lente).
 * Aviso sem marca (loja principal) nao mexe na lente.
 *
 * @param {{ alert: any, canStores: boolean, selectable: boolean,
 *           lensBrandId: string | null, lensOptionIds: readonly (string | null)[] }} input
 * @returns {{ show: boolean, selectBrandId: string | null }}
 */
export function partnerStoreAction({ alert, canStores, selectable, lensBrandId, lensOptionIds }) {
  if (!isPartnerStoreAlert(alert) || !canStores) return { show: false, selectBrandId: null };
  const brandId = alertBrandOf(alert);
  const known = brandId !== null && (Array.isArray(lensOptionIds) ? lensOptionIds : []).includes(brandId);
  return { show: true, selectBrandId: selectable && known && lensBrandId !== brandId ? brandId : null };
}

/** O texto padrao do servidor para tipo sem roteiro proprio: fala de "modulo" do painel. */
const GENERIC_ADVICE = "Abra o módulo indicado e conclua a ação operacional.";

/**
 * "O que fazer", do contexto do servidor. Some quando e o texto padrao (que
 * manda abrir um modulo do painel, sem sentido no celular). Com a causa ja
 * encerrada, a tela diz que o aviso vai fechar sozinho (`causeGone`).
 *
 * @param {{ message?: string, conditionActive?: boolean } | null | undefined} context
 */
export function alertAdvice(context) {
  if (!context) return { text: null, causeGone: false };
  if (context.conditionActive === false) return { text: null, causeGone: true };
  const text = typeof context.message === "string" ? context.message.trim() : "";
  return { text: text && text !== GENERIC_ADVICE ? text : null, causeGone: false };
}
