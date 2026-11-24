import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  OWNER_PAUSE_DESCRIPTION,
  OWNER_PAUSE_MAX_MINUTES,
  OWNER_PAUSE_OVERRIDE_SLACK_MS,
  OWNER_STORE_MAIN,
  OWNER_UNCONFIRMED_MS,
  OWNER_UPDATING_MS,
  allButton,
  applyExpectations,
  buildStores,
  channelLabel,
  channelTap,
  dropExpectations,
  errorKind,
  expectationsFor,
  focusStoreId,
  intentPlan,
  pauseMinutes,
  pauseTouchesNinetyNine,
  permissionNote,
  planAfterFailure,
  planAfterSuccess,
  planPause,
  planRemaining,
  planReopen,
  readOutcome,
  reasonKey,
  reopenDoneKey,
  reopenLeavesClosed,
  stepKey,
  stepRequest,
  storeButton,
  storeLine,
  storeReason,
  storesPermissions,
  untilParts,
} from "./owner-stores-model.js";

/* ------------------------------------------------------------ cenario */

// 20/11/2026 20:00 em Sao Paulo (UTC-3) = 23:00 UTC.
const NOW = Date.parse("2026-11-20T23:00:00.000Z");
const SP = { locale: "pt-BR", timeZone: "America/Sao_Paulo" };
const at = (minutes) => new Date(NOW + minutes * 60_000).toISOString();

const BRANDS = [
  { id: "b-cas", name: "Caseritta Pizzaria", logoUrl: "x.png", isActive: true },
  { id: "b-sab", name: "Sabor que Vicia", logoUrl: null, isActive: true },
  { id: "b-dom", name: "Dom Vitório", logoUrl: null, isActive: true },
];

const card = (publicId, provider, brandId, partner = {}, publicStore = {}) => ({
  connection: { publicId, provider, displayName: publicId, status: "ACTIVE", brandId, brandName: BRANDS.find((b) => b.id === brandId)?.name ?? null },
  partner: { state: "OPEN", pausedUntil: null, pauseDescription: null, reason: null, ...partner },
  publicStore: { pausedUntil: null, branchPausedUntil: null, live: true, ...publicStore },
});

const overviewOf = (stores, branchPausedUntil = null) => ({ generatedAt: new Date(NOW).toISOString(), branchPausedUntil, stores });

const FULL = overviewOf([
  card("c-cas-if", "ifood", "b-cas"),
  card("c-cas-99", "ninetynine-food", "b-cas"),
  card("c-sab-if", "ifood", "b-sab"),
  card("c-sab-99", "ninetynine-food", "b-sab"),
  card("c-dom-if", "ifood", "b-dom"),
  card("c-dom-99", "ninetynine-food", "b-dom"),
  card("c-main-if", "ifood", null),
]);

const ALL = storesPermissions({ storesManage: true, channelManage: true }, true);
const ch = (store, key) => store.channels.find((c) => c.key === key);
const storesWith = (overview, brands = BRANDS, lens = null) => buildStores({ overview, brands, lensBrandId: lens, nowMs: NOW }).stores;

/* ------------------------------------------------------------- matriz */

test("matriz: as 3 marcas na ordem da lista e a principal por ultimo, 3 canais cada (pega loja faltando ou fora de ordem)", () => {
  const stores = storesWith(FULL);
  assert.deepEqual(stores.map((s) => s.id), ["b-cas", "b-sab", "b-dom", OWNER_STORE_MAIN]);
  for (const store of stores) assert.deepEqual(store.channels.map((c) => c.key), ["online", "ifood", "ninetynine"]);
  assert.ok(ch(stores[3], "ifood").state === "open" && ch(stores[3], "ninetynine").state === "missing");
});

test("marca SEM conexao vira cartao pela lista, com iFood e 99Food 'nao conectado' (pega a marca que sumia)", () => {
  const stores = storesWith(overviewOf([card("c-cas-if", "ifood", "b-cas")]));
  const dom = stores.find((s) => s.id === "b-dom");
  assert.ok(dom, "Dom Vitorio sem conexao sumiu");
  assert.ok(ch(dom, "online").state === "open");
  assert.ok(ch(dom, "ifood").state === "missing" && ch(dom, "ninetynine").state === "missing");
  // Sem conexao sem marca, a principal nao vira loja quando ha marcas.
  assert.ok(!stores.some((s) => s.main));
});

test("conexao sem marca cria a loja principal; casa sem marca nenhuma tambem tem a principal (pega a principal que nao aparecia)", () => {
  assert.ok(storesWith(FULL).some((s) => s.main));
  const solo = storesWith(overviewOf([]), []);
  assert.ok(solo.length === 1 && solo[0].main && ch(solo[0], "online").state === "open");
});

test("sem a lista de marcas (sem branch.manage) as marcas saem dos cartoes, com o nome deles (pega aba vazia para gerente)", () => {
  const stores = storesWith(FULL, []);
  assert.deepEqual(stores.map((s) => s.name), ["Caseritta Pizzaria", "Sabor que Vicia", "Dom Vitório", null]);
});

test("marca desligada fica de fora, mesmo com conexao (pega pausar marca desligada, que o servidor recusa)", () => {
  const brands = BRANDS.map((b) => (b.id === "b-sab" ? { ...b, isActive: false } : b));
  assert.ok(!storesWith(FULL, brands).some((s) => s.id === "b-sab"));
});

test("a lente recorta: uma marca so, ou so a principal (pega cartao de outra marca na lente)", () => {
  assert.deepEqual(storesWith(FULL, BRANDS, "b-dom").map((s) => s.id), ["b-dom"]);
  assert.deepEqual(storesWith(FULL, BRANDS, OWNER_STORE_MAIN).map((s) => s.id), [OWNER_STORE_MAIN]);
});

test("parceiro de fora do app (outro provedor) nao cria canal nem loja principal (pega cartao fantasma)", () => {
  const stores = storesWith(overviewOf([card("c-x", "anota-ai", null)]));
  assert.ok(!stores.some((s) => s.main));
});

test("loja online: pausa da marca pela lista, pausa da filial inteira e as duas (pega reabrir errado)", () => {
  const brands = BRANDS.map((b) => (b.id === "b-cas" ? { ...b, publicPausedUntil: at(30) } : b));
  const own = storesWith(FULL, brands);
  assert.ok(ch(own[0], "online").state === "paused" && ch(own[0], "online").cause === "own");
  assert.ok(ch(own[1], "online").state === "open");
  const branch = storesWith(overviewOf(FULL.stores, at(90)), BRANDS);
  assert.ok(branch.every((s) => ch(s, "online").state === "paused" && ch(s, "online").cause === "branch"));
  const both = storesWith(overviewOf(FULL.stores, at(90)), brands);
  assert.ok(ch(both[0], "online").cause === "both" && ch(both[0], "online").until === at(90));
  // Pausa vencida nao conta.
  const old = BRANDS.map((b) => ({ ...b, publicPausedUntil: at(-5) }));
  assert.ok(storesWith(FULL, old).every((s) => ch(s, "online").state === "open"));
});

test("loja online da marca sem lista: a pausa vem do cartao quando passa da filial (pega a pausa da marca perdida)", () => {
  const overview = overviewOf([card("c-cas-if", "ifood", "b-cas", {}, { pausedUntil: at(45) })]);
  const [cas] = storesWith(overview, []);
  assert.ok(ch(cas, "online").state === "paused" && ch(cas, "online").cause === "own");
});

test("parceiro: PAUSED com fim, CLOSED com motivo, UNKNOWN e duas conexoes do mesmo canal (pega estado engolido)", () => {
  const overview = overviewOf([
    card("c-cas-if", "ifood", "b-cas", { state: "PAUSED", pausedUntil: at(60) }),
    card("c-cas-99", "ninetynine-food", "b-cas", { state: "PAUSED", pausedUntil: null }),
    card("c-dom-if", "ifood", "b-dom", { state: "CLOSED", reason: "CLOSED" }),
    card("c-dom-if2", "ifood", "b-dom", { state: "OPEN" }),
    card("c-sab-if", "ifood", "b-sab", { state: "UNKNOWN", reason: "CONNECTION_NOT_LIVE" }),
  ]);
  const stores = storesWith(overview);
  assert.ok(ch(stores[0], "ifood").until === at(60));
  assert.ok(ch(stores[0], "ninetynine").state === "paused" && ch(stores[0], "ninetynine").until === null);
  assert.ok(ch(stores[2], "ifood").state === "closed" && ch(stores[2], "ifood").reason === "CLOSED");
  assert.ok(ch(stores[2], "ifood").connections.length === 2);
  assert.ok(ch(stores[1], "ifood").state === "unknown");
});

/* --------------------------------------------------------------- horas */

test("hora da FILIAL: hoje so a hora, virada do dia com 'amanha', longe so a data (pega hora do aparelho e dia errado)", () => {
  const today = untilParts(at(74), NOW, SP); // 21:14
  assert.ok(today.kind === "Today" && today.time === "21:14", JSON.stringify(today));
  const tomorrow = untilParts(at(360), NOW, SP); // 02:00 do dia 21
  assert.ok(tomorrow.kind === "Tomorrow" && tomorrow.time === "02:00", JSON.stringify(tomorrow));
  const week = untilParts(at(OWNER_PAUSE_MAX_MINUTES), NOW, SP);
  assert.ok(week.kind === "Date" && week.date === "27/11", JSON.stringify(week));
  // Mesmo instante em Manaus (UTC-4) ainda e hoje, 22:00 -> 01:00 ja e amanha la? 23:00 UTC + 360 = 05:00 UTC = 01:00 em Manaus.
  const manaus = untilParts(at(360), NOW, { locale: "pt-BR", timeZone: "America/Manaus" });
  assert.ok(manaus.kind === "Tomorrow" && manaus.time === "01:00", JSON.stringify(manaus));
});

/* -------------------------------------------------------------- textos */

const one = (overview, brands = BRANDS) => storesWith(overview, brands)[0];
const casWith = (ifood, ninety, online) =>
  overviewOf([card("c-cas-if", "ifood", "b-cas", ifood), card("c-cas-99", "ninetynine-food", "b-cas", ninety)]);

test("linha do cartao em cada combinacao (pega texto de estado trocado ou plural errado)", () => {
  const line = (store) => storeLine(store, NOW, SP);
  assert.deepEqual(line(one(casWith({}, {}))), { key: "owner.stores.line.openAll", params: { n: 3 }, tone: "ok" });
  const p1 = line(one(casWith({ state: "PAUSED", pausedUntil: at(30) }, {})));
  assert.ok(p1.key === "owner.stores.line.pausedOne" && p1.params.n === 1 && p1.tone === "wait");
  const c2 = line(one(casWith({ state: "CLOSED" }, { state: "CLOSED" })));
  assert.ok(c2.key === "owner.stores.line.closedMany" && c2.params.n === 2 && c2.tone === "off");
  const u1 = line(one(casWith({ state: "UNKNOWN" }, {})));
  assert.ok(u1.key === "owner.stores.line.unknownOne" && u1.tone === "unknown");
  const mixed = line(one(casWith({ state: "PAUSED", pausedUntil: at(30) }, { state: "CLOSED" })));
  assert.ok(mixed.key === "owner.stores.line.stopped" && mixed.params.n === 2 && mixed.tone === "off");
  const brands = BRANDS.map((b) => ({ ...b, publicPausedUntil: at(74) }));
  const whole = line(one(casWith({ state: "PAUSED", pausedUntil: at(74) }, { state: "PAUSED" }), brands));
  assert.ok(whole.key === "owner.stores.line.pausedUntilToday" && whole.params.time === "21:14", JSON.stringify(whole));
  const late = BRANDS.map((b) => ({ ...b, publicPausedUntil: at(360) }));
  const tomorrow = line(one(casWith({ state: "PAUSED", pausedUntil: at(360) }, { state: "PAUSED" }), late));
  assert.ok(tomorrow.key === "owner.stores.line.pausedUntilTomorrow" && tomorrow.params.time === "02:00");
  const week = BRANDS.map((b) => ({ ...b, publicPausedUntil: at(OWNER_PAUSE_MAX_MINUTES) }));
  const byYou = line(one(casWith({ state: "PAUSED", pausedUntil: at(OWNER_PAUSE_MAX_MINUTES) }, { state: "PAUSED" }), week));
  assert.ok(byYou.key === "owner.stores.line.pausedByYou", byYou.key);
  // So a loja online (sem parceiro): "Aberta na loja online", nunca "nos 1 canais".
  assert.ok(line(storesWith(overviewOf([]))[0]).key === "owner.stores.line.openOnline");
  // Tres parados de jeitos diferentes nao vira "Pausada": paused + closed + unknown.
  const three = line(one(casWith({ state: "CLOSED" }, { state: "UNKNOWN" }), BRANDS.map((b) => ({ ...b, publicPausedUntil: at(10) }))));
  assert.ok(three.key === "owner.stores.line.stopped" && three.params.n === 3);
});

test("canal em palavras: aberta, ate hora, em pausa sem hora, fechada, sem resposta, nao conectado, atualizando (pega estado so na cor)", () => {
  const label = (channel) => channelLabel(channel, NOW, SP);
  const base = { key: "ifood", until: null, reason: null, connections: [], cause: null, ownUntil: null };
  assert.ok(label({ ...base, state: "open" }).key === "owner.stores.channel.open");
  const until = label({ ...base, state: "paused", until: at(74) });
  assert.ok(until.key === "owner.stores.channel.untilToday" && until.params.time === "21:14");
  assert.ok(label({ ...base, state: "paused", until: at(360) }).key === "owner.stores.channel.untilTomorrow");
  assert.ok(label({ ...base, state: "paused" }).key === "owner.stores.channel.paused");
  assert.ok(label({ ...base, state: "closed" }).tone === "off");
  assert.ok(label({ ...base, state: "unknown" }).key === "owner.stores.channel.unknown");
  assert.ok(label({ ...base, state: "missing" }).key === "owner.stores.channel.missing");
  assert.ok(label({ ...base, state: "open", updating: true }).key === "owner.stores.channel.updating");
});

test("motivo do servidor em palavras, e o codigo cru quando nao se conhece (pega motivo escondido)", () => {
  assert.ok(reasonKey("CLOSED").key === "owner.stores.reason.closed");
  assert.ok(reasonKey("CONNECTION_NOT_LIVE").key === "owner.stores.reason.notLive");
  const raw = reasonKey("MERCHANT_SUSPENDED");
  assert.ok(raw.key === "owner.stores.reason.code" && raw.params.code === "MERCHANT_SUSPENDED");
  assert.ok(reasonKey(null).key === "owner.stores.reason.none");
});

/* ---------------------------------------------------------- permissoes */

test("permissoes: sem branch.manage so leitura; sem settings.manage ou sem capacidade os canais ficam so leitura (pega botao morto)", () => {
  const none = storesPermissions({ storesManage: false, channelManage: false }, true);
  const noChannel = storesPermissions({ storesManage: true, channelManage: false }, true);
  const noCap = storesPermissions({ storesManage: true, channelManage: true }, false);
  assert.ok(permissionNote(none) === "owner.stores.note.readOnly");
  assert.ok(permissionNote(noChannel) === "owner.stores.note.noChannelPermission");
  assert.ok(permissionNote(noCap) === "owner.stores.note.noCapability");
  assert.ok(permissionNote(ALL) === "owner.stores.note.hint");
  const [cas] = storesWith(FULL);
  // Sem branch.manage: nenhum botao, nenhum toque de pausa.
  assert.ok(storeButton(cas, none) === null && allButton([cas], none, null) === null);
  for (const key of ["online", "ifood", "ninetynine"]) assert.ok(channelTap(cas, key, none).kind === "none");
  // So settings.manage (sem branch.manage): continua tudo so leitura, iFood inclusive.
  const onlyChannel = storesPermissions({ storesManage: false, channelManage: true }, true);
  assert.ok(permissionNote(onlyChannel) === "owner.stores.note.readOnly" && channelTap(cas, "ifood", onlyChannel).kind === "none");
  // Sem a permissao do canal: a marca inteira e a loja online seguem; iFood/99 nao.
  assert.ok(storeButton(cas, noChannel).kind === "pause");
  assert.ok(channelTap(cas, "online", noChannel).kind === "pause");
  assert.ok(channelTap(cas, "ifood", noChannel).kind === "none" && channelTap(cas, "ifood", noCap).kind === "none");
  assert.ok(channelTap(cas, "ifood", ALL).kind === "pause");
});

/* -------------------------------------------------------------- toques */

test("toque no canal: aberto pausa so ele; pausado reabre so ele; fechado/sem resposta so explica; nao conectado nada (pega botao que nao funciona)", () => {
  const overview = overviewOf([
    card("c-cas-if", "ifood", "b-cas", { state: "PAUSED", pausedUntil: at(30) }),
    card("c-dom-if", "ifood", "b-dom", { state: "CLOSED", reason: "CLOSED" }),
    card("c-sab-if", "ifood", "b-sab", { state: "UNKNOWN" }),
  ]);
  const [cas, sab, dom] = storesWith(overview);
  assert.deepEqual(channelTap(cas, "ifood", ALL), { kind: "reopen", target: { scope: "channel", storeId: "b-cas", channel: "ifood" } });
  assert.deepEqual(channelTap(cas, "online", ALL), { kind: "pause", target: { scope: "channel", storeId: "b-cas", channel: "online" } });
  assert.ok(channelTap(dom, "ifood", ALL).kind === "info");
  assert.ok(channelTap(sab, "ifood", ALL).kind === "info");
  assert.ok(channelTap(cas, "ninetynine", ALL).kind === "none");
});

test("botao do cartao: um canal parado reabre SO ele; dois reabrem a loja; so fechado pelo parceiro vira Pausar (pega Reabrir que nao reabre)", () => {
  const one = storesWith(overviewOf([card("c-cas-if", "ifood", "b-cas", { state: "PAUSED", pausedUntil: at(30) })]))[0];
  assert.deepEqual(storeButton(one, ALL), { kind: "reopen", target: { scope: "channel", storeId: "b-cas", channel: "ifood" } });
  // Sem a permissao do canal o "Reabrir" age na marca inteira (o canal e so leitura).
  const noChannel = storesPermissions({ storesManage: true, channelManage: false }, true);
  assert.deepEqual(storeButton(one, noChannel), { kind: "reopen", target: { scope: "store", storeId: "b-cas" } });
  const brands = BRANDS.map((b) => (b.id === "b-cas" ? { ...b, publicPausedUntil: at(30) } : b));
  const two = storesWith(overviewOf([card("c-cas-if", "ifood", "b-cas", { state: "PAUSED", pausedUntil: at(30) })]), brands)[0];
  assert.deepEqual(storeButton(two, ALL), { kind: "reopen", target: { scope: "store", storeId: "b-cas" } });
  const closed = storesWith(overviewOf([card("c-dom-if", "ifood", "b-dom", { state: "CLOSED" })]), [BRANDS[2]])[0];
  assert.deepEqual(storeButton(closed, ALL), { kind: "pause", target: { scope: "store", storeId: "b-dom" } });
});

test("botao de baixo: pausar todas, reabrir todas quando nada abre, e a loja inteira com uma marca na lente (pega alcance errado)", () => {
  const stores = storesWith(FULL);
  assert.deepEqual(allButton(stores, ALL, null), { kind: "pause", target: { scope: "all" } });
  assert.deepEqual(allButton(storesWith(FULL, BRANDS, "b-dom"), ALL, "b-dom"), { kind: "pause", target: { scope: "store", storeId: "b-dom" } });
  const paused = overviewOf(FULL.stores.map((c) => ({ ...c, partner: { ...c.partner, state: "PAUSED", pausedUntil: at(30) } })), at(30));
  assert.ok(allButton(storesWith(paused), ALL, null).kind === "reopen");
});

test("loja online da PRINCIPAL com parceiro sem marca: o toque e SO o canal, nunca a principal inteira (pega o D1: pausar a loja online fechava o iFood)", () => {
  const main = storesWith(FULL).find((s) => s.main);
  const tap = channelTap(main, "online", ALL);
  assert.deepEqual(tap, { kind: "pause", target: { scope: "channel", storeId: OWNER_STORE_MAIN, channel: "online" } });
  const solo = storesWith(overviewOf([]), [])[0];
  assert.ok(channelTap(solo, "online", ALL).target.scope === "channel");
});

test("D1: pausar e reabrir a loja online da PRINCIPAL vai com partner:false e nao toca no iFood sem marca (pega o parceiro fechado ou reaberto escondido)", () => {
  const stores = storesWith(FULL);
  const main = stores.find((s) => s.main);
  const pause = planPause(channelTap(main, "online", ALL).target, 60, stores, ALL, NOW);
  assert.deepEqual(routes(pause), ['POST /v1/storefront/stores/pause {"minutes":60,"target":"main","publicStore":true,"partner":false}']);
  // A tela espera mudar SO a loja online (o iFood sem marca nao vira "Atualizando").
  assert.deepEqual(expectationsFor({ scope: "channel", storeId: OWNER_STORE_MAIN, channel: "online" }, "pause", stores, NOW).map((e) => e.channel), ["online"]);
  // Pausada pela pausa da principal, com o iFood sem marca TAMBEM pausado: reabrir e so a loja online.
  const paused = buildStores({
    overview: richOf([...RICH_CARDS, card("c-main-if", "ifood", null, { state: "PAUSED", pausedUntil: at(30) })], RICH_BRANDS, { pausedUntil: at(25), pauseReason: null }),
    nowMs: NOW,
  }).stores;
  const reopenTap = channelTap(paused.find((s) => s.main), "online", ALL);
  assert.deepEqual(reopenTap, { kind: "reopen", target: { scope: "channel", storeId: OWNER_STORE_MAIN, channel: "online" } });
  assert.deepEqual(routes(planReopen(reopenTap.target, paused, ALL)), ['POST /v1/storefront/stores/pause {"minutes":0,"target":"main","publicStore":true,"partner":false}']);
  // O botao "Pausar" da loja principal inteira continua levando o parceiro junto (sem partner:false).
  assert.deepEqual(routes(planPause({ scope: "store", storeId: OWNER_STORE_MAIN }, 30, stores, ALL, NOW)), ['POST /v1/storefront/stores/pause {"minutes":30,"target":"main","publicStore":true}']);
});

test("API antiga recusa o campo partner (400): vira 'outdated' e a tela NAO repete sem o campo (pega o D1 voltando em silencio)", () => {
  const old = { status: 400, payload: { message: ["property partner should not exist"], error: "Bad Request", statusCode: 400 } };
  assert.ok(errorKind(old) === "outdated");
  assert.ok(errorKind({ status: 400, payload: { message: "property partner should not exist" } }) === "outdated");
  // Outro 400 de validacao continua generico.
  assert.ok(errorKind({ status: 400, payload: { message: ["minutes must not be less than 0"] } }) === "other");
  assert.ok(errorKind({ status: 400, payload: { message: ["property partnerX should not exist"] } }) === "other");
});

/* -------------------------------------------------------------- planos */

const routes = (steps) => steps.map((step) => {
  const request = stepRequest(step);
  return `${request.method} ${request.path} ${request.body ? JSON.stringify(request.body) : ""}`.trim();
});

test("pausar UM canal: iFood por 30 min na rota do parceiro com o motivo do MaWall; loja online pela marca sem parceiro (pega rota e corpo)", () => {
  const stores = storesWith(FULL);
  const ifood = planPause({ scope: "channel", storeId: "b-dom", channel: "ifood" }, 30, stores, ALL, NOW);
  assert.deepEqual(routes(ifood), [`POST /integrations/connections/c-dom-if/merchant/interruptions {"description":"${OWNER_PAUSE_DESCRIPTION}","minutes":30}`]);
  assert.ok(stepRequest(ifood[0]).permission === "settings.manage");
  const online = planPause({ scope: "channel", storeId: "b-cas", channel: "online" }, 60, stores, ALL, NOW);
  assert.deepEqual(routes(online), ['POST /v1/storefront/brands/b-cas/pause {"minutes":60,"partner":false,"publicStore":true}']);
  assert.ok(stepRequest(online[0]).permission === "branch.manage");
});

test("'Ate eu reabrir' manda o teto do servidor: 7 dias (nao existe pausa sem prazo)", () => {
  assert.ok(pauseMinutes(0) === 10_080 && pauseMinutes(60) === 60 && pauseMinutes(99_999) === 10_080);
});

test("pausar a marca inteira: tudo aberto vai numa chamada com o parceiro junto (pega chamada a mais)", () => {
  const steps = planPause({ scope: "store", storeId: "b-sab" }, 60, storesWith(FULL), ALL, NOW);
  assert.deepEqual(routes(steps), ['POST /v1/storefront/brands/b-sab/pause {"minutes":60,"partner":true,"publicStore":true}']);
});

test("pausar a marca com o iFood FECHADO pelo parceiro: nao mexe nele, pausa o resto canal por canal (pega mexer no que o parceiro fechou)", () => {
  const overview = overviewOf([card("c-dom-if", "ifood", "b-dom", { state: "CLOSED" }), card("c-dom-99", "ninetynine-food", "b-dom")]);
  const steps = planPause({ scope: "store", storeId: "b-dom" }, 30, storesWith(overview, [BRANDS[2]]), ALL, NOW);
  assert.deepEqual(routes(steps), [
    'POST /v1/storefront/brands/b-dom/pause {"minutes":30,"partner":false,"publicStore":true}',
    `POST /integrations/connections/c-dom-99/merchant/interruptions {"description":"${OWNER_PAUSE_DESCRIPTION}","minutes":30}`,
  ]);
  assert.ok(!routes(steps).some((r) => r.includes("c-dom-if")));
});

test("pausa nova sobrescreve a do iFood mais curta: apaga e cria; a mais longa fica (pega ordem nova ignorada)", () => {
  const overview = overviewOf([
    card("c-cas-if", "ifood", "b-cas", { state: "PAUSED", pausedUntil: at(20) }),
    card("c-cas-99", "ninetynine-food", "b-cas"),
  ]);
  const stores = storesWith(overview, [BRANDS[0]]);
  const longer = planPause({ scope: "store", storeId: "b-cas" }, 120, stores, ALL, NOW);
  assert.deepEqual(longer.map((s) => s.kind), ["brandPause", "clearInterruptions", "createInterruption", "createInterruption"]);
  assert.ok(longer[1].publicId === "c-cas-if" && longer[3].publicId === "c-cas-99");
  const shorter = planPause({ scope: "store", storeId: "b-cas" }, 10, stores, ALL, NOW);
  assert.deepEqual(shorter.map((s) => s.kind), ["brandPause"]);
  // Pausar todas tambem sobrescreve a mais curta.
  const all = planPause({ scope: "all" }, 120, stores, ALL, NOW);
  assert.deepEqual(routes(all).slice(0, 1), ['POST /v1/storefront/stores/pause {"minutes":120,"target":"all","publicStore":true}']);
  assert.deepEqual(all.slice(1).map((s) => `${s.kind}:${s.publicId}`), ["clearInterruptions:c-cas-if", "createInterruption:c-cas-if"]);
});

test("pausar todas e a principal: uma rota so, com o alcance certo (pega 'todas' que pulava a principal)", () => {
  const stores = storesWith(FULL);
  assert.deepEqual(routes(planPause({ scope: "all" }, 30, stores, ALL, NOW)), ['POST /v1/storefront/stores/pause {"minutes":30,"target":"all","publicStore":true}']);
  assert.deepEqual(routes(planPause({ scope: "store", storeId: OWNER_STORE_MAIN }, 30, stores, ALL, NOW)), ['POST /v1/storefront/stores/pause {"minutes":30,"target":"main","publicStore":true}']);
});

test("reabrir: canal do parceiro apaga as pausas dele; a marca com minutes 0; todas com a pausa da filial junto (pega reabrir pela metade)", () => {
  const overview = overviewOf(
    [card("c-cas-if", "ifood", "b-cas", { state: "PAUSED", pausedUntil: at(30) }), card("c-cas-99", "ninetynine-food", "b-cas", { state: "PAUSED" })],
    at(60),
  );
  const stores = storesWith(overview, [BRANDS[0]]);
  assert.deepEqual(routes(planReopen({ scope: "channel", storeId: "b-cas", channel: "ifood" }, stores, ALL)), ["DELETE /integrations/connections/c-cas-if/merchant/interruptions"]);
  const store = planReopen({ scope: "store", storeId: "b-cas" }, stores, ALL);
  assert.deepEqual(routes(store), [
    'POST /v1/storefront/brands/b-cas/pause {"minutes":0,"partner":false,"publicStore":true}',
    'PUT /v1/storefront/config/pause {"minutes":0}',
    "DELETE /integrations/connections/c-cas-if/merchant/interruptions",
    "DELETE /integrations/connections/c-cas-99/merchant/interruptions",
  ]);
  const noChannel = storesPermissions({ storesManage: true, channelManage: false }, true);
  assert.deepEqual(routes(planReopen({ scope: "store", storeId: "b-cas" }, stores, noChannel)).slice(0, 1), ['POST /v1/storefront/brands/b-cas/pause {"minutes":0,"partner":true,"publicStore":true}']);
  const all = planReopen({ scope: "all" }, stores, noChannel, at(60));
  assert.deepEqual(routes(all), ['POST /v1/storefront/stores/pause {"minutes":0,"target":"all","publicStore":true}', 'PUT /v1/storefront/config/pause {"minutes":0}']);
  // Loja online parada SO pela filial: reabrir e o PUT da filial, sem tocar na marca.
  const branchOnly = planReopen({ scope: "channel", storeId: "b-cas", channel: "online" }, stores, ALL);
  assert.deepEqual(routes(branchOnly), ['PUT /v1/storefront/config/pause {"minutes":0}']);
});

test("a 99Food entra no aviso de 'sem tempo' so quando a pausa a inclui (pega aviso falso ou faltando)", () => {
  const stores = storesWith(FULL);
  assert.ok(pauseTouchesNinetyNine({ scope: "all" }, stores));
  assert.ok(pauseTouchesNinetyNine({ scope: "store", storeId: "b-cas" }, stores));
  assert.ok(!pauseTouchesNinetyNine({ scope: "store", storeId: OWNER_STORE_MAIN }, stores));
  assert.ok(!pauseTouchesNinetyNine({ scope: "channel", storeId: "b-cas", channel: "ifood" }, stores));
  assert.ok(pauseTouchesNinetyNine({ scope: "channel", storeId: "b-cas", channel: "ninetynine" }, stores));
  const closed = storesWith(overviewOf([card("c-dom-if", "ifood", "b-dom", { state: "CLOSED" })]), [BRANDS[2]]);
  assert.ok(reopenLeavesClosed({ scope: "store", storeId: "b-dom" }, closed));
});

test("chave por passo: a mesma em toda tentativa, no formato do servidor (pega chave nova a cada clique)", () => {
  assert.ok(stepKey("abc-123", 2) === stepKey("abc-123", 2));
  assert.ok(stepKey("abc-123", 2) !== stepKey("abc-123", 3));
  assert.match(stepKey("abc-123", 1, "pausa/1 x"), /^[A-Za-z0-9._:-]{8,200}$/);
});

/* ------------------------------------------------------ depois de escrever */

test("resultado parcial do pausar todas: a marca que falhou e o canal que nao fechou (pega falha escondida)", () => {
  const step = { kind: "storesPause", body: { minutes: 30, target: "all", publicStore: true } };
  const outcome = readOutcome(step, {
    stores: [
      { brandId: null, name: null, partnerStores: [], error: null },
      { brandId: "b-cas", name: "Caseritta Pizzaria", partnerStores: [{ provider: "ifood", done: true }], error: null },
      { brandId: "b-sab", name: "Sabor que Vicia", partnerStores: [], error: "Marca nao encontrada" },
      { brandId: "b-dom", name: "Dom Vitório", partnerStores: [{ provider: "ninetynine-food", done: false, error: "falhou" }], error: null },
    ],
  });
  assert.deepEqual(outcome.failures.map((f) => `${f.storeId}:${f.channel}`), ["b-sab:null", "b-dom:ninetynine"]);
  const reopen = readOutcome({ kind: "brandPause", brandId: "b-cas", body: { minutes: 0 } }, { partnerStores: [{ provider: "ifood", done: true, pausedByOther: true }] });
  assert.deepEqual(reopen.heldByOther, [{ storeId: "b-cas", channel: "ifood" }]);
});

test("Atualizando ate o servidor bater, e nunca alem do prazo (pega tela mentindo 'pausada' ou 'aberta')", () => {
  const stores = storesWith(FULL);
  const expected = expectationsFor({ scope: "store", storeId: "b-cas" }, "pause", stores, NOW);
  assert.deepEqual(expected.map((e) => e.channel), ["online", "ifood", "ninetynine"]);
  const first = applyExpectations(stores, expected, NOW + 1000);
  assert.ok(first.stores[0].channels.every((c) => c.updating) && first.pending.length === 3);
  assert.ok(!first.stores[1].channels.some((c) => c.updating));
  // O servidor ja mostra o iFood pausado: so ele sai do "Atualizando".
  const later = buildStores({ overview: overviewOf([card("c-cas-if", "ifood", "b-cas", { state: "PAUSED", pausedUntil: at(60) }), card("c-cas-99", "ninetynine-food", "b-cas")]), brands: [BRANDS[0]], nowMs: NOW }).stores;
  const second = applyExpectations(later, expected, NOW + 5000);
  assert.deepEqual(second.stores[0].channels.map((c) => Boolean(c.updating)), [true, false, true]);
  // Passou do prazo: mostra o que o servidor diz.
  assert.ok(applyExpectations(later, expected, NOW + 60_000).pending.length === 0);
  // O que falhou nao fica "Atualizando".
  const kept = dropExpectations(expected, { failures: [{ storeId: "b-cas", channel: "ninetynine", message: null }], heldByOther: [] });
  assert.deepEqual(kept.map((e) => e.channel), ["online", "ifood"]);
});

/* ------------------------------------------- servidor novo (onda S4/F6) */

// O overview NOVO: as marcas e a loja principal vem nele (so settings.view).
const richOf = (stores, brands, mainStore = { pausedUntil: null, pauseReason: null }, branchPausedUntil = null) => ({
  ...overviewOf(stores, branchPausedUntil),
  brands,
  mainStore,
});
const RICH_BRANDS = [
  { id: "b-cas", name: "Caseritta Pizzaria", logoUrl: "cas.png", coverUrl: "cas-capa.webp", accentColor: "#b23a1e", isActive: true, publicPausedUntil: null, publicPauseReason: null },
  { id: "b-sab", name: "Sabor que Vicia", logoUrl: "sab.png", coverUrl: null, accentColor: null, isActive: true, publicPausedUntil: null, publicPauseReason: null },
  { id: "b-dom", name: "Dom Vitório", logoUrl: null, coverUrl: null, accentColor: "url(x)", isActive: true, publicPausedUntil: null, publicPauseReason: null },
];
const RICH_CARDS = [
  card("c-cas-if", "ifood", "b-cas"),
  card("c-cas-99", "ninetynine-food", "b-cas"),
  card("c-sab-if", "ifood", "b-sab"),
];

test("overview novo: marca SEM conexao aparece mesmo sem a lista da lente, com logo e capa do overview (pega Dom Vitorio sumindo para quem so tem settings.view)", () => {
  const stores = buildStores({ overview: richOf(RICH_CARDS, RICH_BRANDS), brands: [], nowMs: NOW }).stores;
  assert.deepEqual(stores.map((s) => s.id), ["b-cas", "b-sab", "b-dom"]);
  const dom = stores.find((s) => s.id === "b-dom");
  assert.ok(dom.name === "Dom Vitório" && ch(dom, "online").state === "open" && ch(dom, "ifood").state === "missing");
  assert.ok(stores[0].logoUrl === "cas.png" && stores[0].coverUrl === "cas-capa.webp" && stores[0].accentColor === "#b23a1e");
  // Cor que nao e cor (vem do cadastro) nao chega ao CSS.
  assert.ok(dom.accentColor === null);
});

test("overview novo vale mais que a lista da lente: nome e logo do overview (pega logo velho da lista que pede branch.manage)", () => {
  const lensList = BRANDS.map((b) => ({ ...b, name: `${b.name} (velho)`, logoUrl: "velho.png" }));
  const stores = buildStores({ overview: richOf(RICH_CARDS, RICH_BRANDS), brands: lensList, nowMs: NOW }).stores;
  assert.ok(stores[0].name === "Caseritta Pizzaria" && stores[0].logoUrl === "cas.png");
});

test("overview novo: pausa da loja online da marca com motivo; vencida vem nula e a loja esta aberta (pega motivo velho de ontem)", () => {
  const brands = RICH_BRANDS.map((b) => (b.id === "b-dom" ? { ...b, publicPausedUntil: at(40), publicPauseReason: "Forno em manutenção" } : b));
  const dom = buildStores({ overview: richOf(RICH_CARDS, brands), nowMs: NOW }).stores.find((s) => s.id === "b-dom");
  assert.ok(ch(dom, "online").state === "paused" && ch(dom, "online").cause === "own" && ch(dom, "online").reason === "Forno em manutenção");
  assert.ok(storeLine(dom, NOW, SP).key === "owner.stores.line.pausedUntilToday");
  const expired = buildStores({ overview: richOf(RICH_CARDS, RICH_BRANDS), nowMs: NOW }).stores.find((s) => s.id === "b-dom");
  assert.ok(ch(expired, "online").state === "open" && ch(expired, "online").reason === null);
  // So a pausa da FILIAL inteira: o motivo da marca nao aparece.
  const branchOnly = buildStores({ overview: richOf(RICH_CARDS, RICH_BRANDS, undefined, at(90)), nowMs: NOW }).stores.find((s) => s.id === "b-dom");
  assert.ok(ch(branchOnly, "online").cause === "branch" && ch(branchOnly, "online").reason === null);
});

test("overview novo: marca sem conexao pausa e reabre SO a loja online pela rota da marca (pega reabrir mandando o parceiro junto)", () => {
  const brands = RICH_BRANDS.map((b) => (b.id === "b-dom" ? { ...b, publicPausedUntil: at(40) } : b));
  const stores = buildStores({ overview: richOf(RICH_CARDS, brands), nowMs: NOW }).stores;
  const dom = stores.find((s) => s.id === "b-dom");
  const tap = channelTap(dom, "online", ALL);
  assert.ok(tap.kind === "reopen" && tap.target.scope === "channel");
  assert.deepEqual(planReopen(tap.target, stores, ALL), [{ kind: "brandPause", brandId: "b-dom", body: { minutes: 0, partner: false, publicStore: true } }]);
  const open = buildStores({ overview: richOf(RICH_CARDS, RICH_BRANDS), nowMs: NOW }).stores;
  assert.deepEqual(planPause({ scope: "channel", storeId: "b-dom", channel: "online" }, 30, open, ALL, NOW), [{ kind: "brandPause", brandId: "b-dom", body: { minutes: 30, partner: false, publicStore: true } }]);
});

test("overview novo: a loja principal PAUSADA aparece mesmo sem conexao, com a pausa e o motivo de mainStore; sem pausa, a regra de sempre (pega pausa escondida ou cartao a mais)", () => {
  const stores = buildStores({ overview: richOf(RICH_CARDS, RICH_BRANDS, { pausedUntil: at(25), pauseReason: "Sem entregador" }), nowMs: NOW }).stores;
  const main = stores.find((s) => s.main);
  assert.ok(main, "a principal sumiu sem conexao sem marca");
  assert.ok(ch(main, "online").state === "paused" && ch(main, "online").cause === "own" && ch(main, "online").reason === "Sem entregador");
  assert.ok(channelTap(main, "online", ALL).kind === "reopen");
  // Sem pausa e sem conexao sem marca: sem cartao (3 marcas cabem sem rolar).
  assert.ok(!buildStores({ overview: richOf(RICH_CARDS, RICH_BRANDS), nowMs: NOW }).stores.some((s) => s.main));
  // Pausa vencida vem nula do servidor: sem cartao, sem motivo velho.
  assert.ok(!buildStores({ overview: richOf(RICH_CARDS, RICH_BRANDS, { pausedUntil: null, pauseReason: null }), nowMs: NOW }).stores.some((s) => s.main));
  // Com conexao sem marca: o cartao de sempre, aberto.
  const withMain = buildStores({ overview: richOf([...RICH_CARDS, card("c-main-if", "ifood", null)], RICH_BRANDS), nowMs: NOW }).stores;
  assert.ok(ch(withMain.find((s) => s.main), "online").state === "open");
});

test("servidor antigo (sem brands/mainStore): a matriz e a de antes, sem capa, sem cor, sem motivo (pega tela nova vazando para o servidor velho)", () => {
  const withCover = BRANDS.map((b) => ({ ...b, coverUrl: "capa.webp", accentColor: "#123456", publicPauseReason: "x", publicPausedUntil: at(30) }));
  const stores = buildStores({ overview: FULL, brands: withCover, nowMs: NOW }).stores;
  assert.deepEqual(stores.map((s) => s.id), ["b-cas", "b-sab", "b-dom", OWNER_STORE_MAIN]);
  assert.ok(stores.every((s) => s.coverUrl === null && s.accentColor === null && s.inactive === false));
  assert.ok(stores.slice(0, 3).every((s) => ch(s, "online").reason === null));
  // Desligada some, como antes.
  const off = withCover.map((b) => (b.id === "b-sab" ? { ...b, isActive: false } : b));
  assert.ok(!buildStores({ overview: FULL, brands: off, nowMs: NOW }).stores.some((s) => s.id === "b-sab"));
});

test("overview novo: marca DESLIGADA aparece por ultimo, so para ver, e nenhum plano mexe nela (pega pausa de 7 dias do 'tirar do ar' apagada pelo reabrir todas)", () => {
  const brands = RICH_BRANDS.map((b) => (b.id === "b-sab" ? { ...b, isActive: false } : b));
  const cards = [card("c-cas-if", "ifood", "b-cas", { state: "PAUSED", pausedUntil: at(30) }), card("c-sab-if", "ifood", "b-sab", { state: "PAUSED", pausedUntil: at(7 * 24 * 60) })];
  const stores = buildStores({ overview: richOf(cards, brands), nowMs: NOW }).stores;
  assert.deepEqual(stores.map((s) => s.id), ["b-cas", "b-dom", "b-sab"]);
  const withMain = buildStores({ overview: richOf([...cards, card("c-main-if", "ifood", null)], brands), nowMs: NOW }).stores;
  assert.deepEqual(withMain.map((s) => s.id), ["b-cas", "b-dom", OWNER_STORE_MAIN, "b-sab"]);
  const sab = stores.find((s) => s.id === "b-sab");
  assert.ok(sab.inactive && ch(sab, "online").state === "offline" && ch(sab, "ifood").state === "paused");
  assert.ok(storeLine(sab, NOW, SP).key === "owner.stores.line.offline");
  assert.ok(channelLabel(ch(sab, "online"), NOW, SP).key === "owner.stores.channel.offline");
  assert.ok(storeButton(sab, ALL) === null);
  assert.ok(["online", "ifood", "ninetynine"].every((key) => channelTap(sab, key, ALL).kind === "none"));
  const reopenAll = planReopen({ scope: "all" }, stores, ALL);
  assert.ok(!reopenAll.some((step) => step.publicId === "c-sab-if"), JSON.stringify(reopenAll));
  assert.ok(reopenAll.some((step) => step.publicId === "c-cas-if"));
  assert.ok(!expectationsFor({ scope: "all" }, "reopen", stores, NOW).some((e) => e.storeId === "b-sab"));
  assert.ok(planPause({ scope: "store", storeId: "b-sab" }, 30, stores, ALL, NOW).length === 0);
  // So a desligada na tela: nao ha "todas" a oferecer.
  assert.ok(allButton([sab], ALL, null) === null);
});

test("destaque: a marca do aviso ou da lente, a principal por 'none', e nada quando nao esta na tela (pega rolar para cartao que nao existe)", () => {
  const stores = buildStores({ overview: richOf(RICH_CARDS, RICH_BRANDS, { pausedUntil: at(20), pauseReason: null }), nowMs: NOW }).stores;
  assert.ok(focusStoreId("b-dom", stores) === "b-dom");
  assert.ok(focusStoreId(OWNER_STORE_MAIN, stores) === OWNER_STORE_MAIN);
  assert.ok(focusStoreId("b-outra", stores) === null);
  assert.ok(focusStoreId(null, stores) === null && focusStoreId("", stores) === null && focusStoreId("b-dom", null) === null);
});

test("reabrir e a releitura NAO mostra aberta: diz 'Ainda em pausa' depois do prazo, nunca finge (pega tela dizendo que abriu)", () => {
  const paused = buildStores({ overview: overviewOf([card("c-cas-if", "ifood", "b-cas", { state: "PAUSED", pausedUntil: at(60) })]), brands: [BRANDS[0]], nowMs: NOW }).stores;
  const expected = expectationsFor({ scope: "channel", storeId: "b-cas", channel: "ifood" }, "reopen", paused, NOW);
  // Dentro do prazo: Atualizando.
  assert.ok(ch(applyExpectations(paused, expected, NOW + 5000).stores[0], "ifood").updating === true);
  // Passou o prazo e segue pausado: a tela diz.
  const late = applyExpectations(paused, expected, NOW + OWNER_UPDATING_MS + 1000);
  const ifood = ch(late.stores[0], "ifood");
  assert.ok(late.pending.length === 0 && !ifood.updating && ifood.unconfirmed === "open");
  assert.ok(channelLabel(ifood, NOW, SP).key === "owner.stores.channel.stillPaused");
  assert.ok(storeLine(late.stores[0], NOW, SP).key === "owner.stores.line.notReopened.ifood");
  // O botao segue oferecendo reabrir (nova tentativa).
  assert.ok(storeButton(late.stores[0], ALL)?.kind === "reopen");
  // Muito depois, volta ao normal (sem aviso eterno).
  const gone = applyExpectations(paused, expected, NOW + OWNER_UPDATING_MS + OWNER_UNCONFIRMED_MS + 2000);
  assert.ok(ch(gone.stores[0], "ifood").unconfirmed === undefined);
});

test("reabrir e o parceiro responde FECHADA: diz na hora, sem esperar o prazo; pausar e ver fechada nao e falha (pega 'Atualizando' de 45 s a toa)", () => {
  const before = buildStores({ overview: overviewOf([card("c-cas-if", "ifood", "b-cas", { state: "PAUSED", pausedUntil: at(60) })]), brands: [BRANDS[0]], nowMs: NOW }).stores;
  const expected = expectationsFor({ scope: "channel", storeId: "b-cas", channel: "ifood" }, "reopen", before, NOW);
  const closed = buildStores({ overview: overviewOf([card("c-cas-if", "ifood", "b-cas", { state: "CLOSED", reason: "CLOSED" })]), brands: [BRANDS[0]], nowMs: NOW }).stores;
  const now = applyExpectations(closed, expected, NOW + 3000);
  assert.ok(now.pending.length === 0 && ch(now.stores[0], "ifood").unconfirmed === "open");
  assert.ok(channelLabel(ch(now.stores[0], "ifood"), NOW, SP).key === "owner.stores.channel.stillClosed");
  // O toque mostra o motivo (nao um Reabrir que nao reabre).
  assert.ok(channelTap(now.stores[0], "ifood", ALL).kind === "info");
  const pauseExp = expectationsFor({ scope: "channel", storeId: "b-cas", channel: "ifood" }, "pause", storesWith(overviewOf([card("c-cas-if", "ifood", "b-cas")]), [BRANDS[0]]), NOW);
  const afterPause = applyExpectations(closed, pauseExp, NOW + OWNER_UPDATING_MS + 1000);
  assert.ok(ch(afterPause.stores[0], "ifood").unconfirmed === undefined && !ch(afterPause.stores[0], "ifood").updating);
});

test("pausar e a releitura segue ABERTA depois do prazo: 'Ainda aberta' (pega pausa que nao pegou mostrada como aberta normal)", () => {
  const open = storesWith(overviewOf([card("c-cas-if", "ifood", "b-cas")]), [BRANDS[0]]);
  const expected = expectationsFor({ scope: "channel", storeId: "b-cas", channel: "ifood" }, "pause", open, NOW);
  const late = applyExpectations(open, expected, NOW + OWNER_UPDATING_MS + 1);
  assert.ok(channelLabel(ch(late.stores[0], "ifood"), NOW, SP).key === "owner.stores.channel.stillOpen");
  assert.ok(storeLine(late.stores[0], NOW, SP).key === "owner.stores.line.notPaused.ifood");
});

test("confirmacao do reabrir: so loja online e 'Aberta de novo'; com iFood ou 99Food e 'Pausa removida' (pega botao dizendo que o parceiro abriu)", () => {
  const brands = RICH_BRANDS.map((b) => (b.id === "b-dom" ? { ...b, publicPausedUntil: at(40) } : b));
  const cards = [card("c-cas-if", "ifood", "b-cas", { state: "PAUSED", pausedUntil: at(30) }), card("c-cas-99", "ninetynine-food", "b-cas"), card("c-sab-if", "ifood", "b-sab")];
  const stores = buildStores({ overview: richOf(cards, brands), nowMs: NOW }).stores;
  assert.ok(reopenDoneKey({ scope: "channel", storeId: "b-dom", channel: "online" }, stores) === "owner.stores.sheet.done.reopened");
  assert.ok(reopenDoneKey({ scope: "channel", storeId: "b-cas", channel: "ifood" }, stores) === "owner.stores.sheet.done.pauseRemoved");
  assert.ok(reopenDoneKey({ scope: "store", storeId: "b-cas" }, stores) === "owner.stores.sheet.done.pauseRemoved");
  assert.ok(reopenDoneKey({ scope: "store", storeId: "b-dom" }, stores) === "owner.stores.sheet.done.reopened");
  assert.ok(reopenDoneKey({ scope: "all" }, stores) === "owner.stores.sheet.done.pauseRemoved");
});

test("motivo do cartao: so a pausa propria viva da loja online (pega cartao alto com motivo de pausa que acabou)", () => {
  const brands = RICH_BRANDS.map((b) => (b.id === "b-dom" ? { ...b, publicPausedUntil: at(40), publicPauseReason: "Sem gás" } : b));
  const stores = buildStores({ overview: richOf(RICH_CARDS, brands), nowMs: NOW }).stores;
  assert.ok(storeReason(stores.find((x) => x.id === "b-dom")) === "Sem gás");
  assert.ok(storeReason(stores.find((x) => x.id === "b-cas")) === null && storeReason(null) === null);
});

/* ------------------------------------------- o plano de uma intencao */

// Caseritta com iFood e 99Food abertos e um iFood da Dom FECHADO: pausar a
// Caseritta com a permissao do canal sai em 1 passo; com a 99 fechada, em 3.
const threeStepStores = () =>
  storesWith(overviewOf([card("c-cas-if", "ifood", "b-cas"), card("c-cas-99", "ninetynine-food", "b-cas"), card("c-cas-if2", "ifood", "b-cas", { state: "CLOSED", reason: "CLOSED" })]), [BRANDS[0]]);

/** Um executor de mentira: roda os passos que faltam e falha no indice pedido. */
function fakeRun(plan, failAt, ran) {
  for (const { index } of planRemaining(plan)) {
    if (index === failAt) return planAfterFailure(plan, index, { failures: [], heldByOther: [] });
    ran.push(index);
  }
  return planAfterSuccess(plan, { failures: [], heldByOther: [] });
}

test("nova tentativa retoma do passo que falhou: falha no 3o passo e so o 3o sai de novo (pega pausa da marca e do iFood refeitas, com o servidor executando de novo)", () => {
  const plan = intentPlan({ action: "pause", target: { scope: "store", storeId: "b-cas" }, minutes: 60, stores: threeStepStores(), permissions: ALL, nowMs: NOW });
  assert.deepEqual(plan.steps.map((step) => step.kind), ["brandPause", "createInterruption", "createInterruption"]);
  const ran = [];
  const failed = fakeRun(plan, 2, ran);
  assert.deepEqual(ran, [0, 1]);
  assert.ok(failed.next === 2);
  // A nova tentativa NAO recalcula: os mesmos passos, so o que falhou.
  const retry = [];
  const done = fakeRun(failed, -1, retry);
  assert.deepEqual(retry, [2]);
  assert.ok(done.next === 3 && done.steps === plan.steps && done.nowMs === NOW);
  // Indice errado nao volta para tras nem pula para frente.
  assert.ok(planAfterFailure(failed, 0).next === 2 && planAfterFailure(failed, 99).next === 2);
});

test("a pausa do iFood recem-criada nao e 'mais curta' minutos depois: nada de apagar e recriar (pega a loja reabrindo por um instante)", () => {
  // Logo depois da primeira tentativa: o iFood ja mostra a pausa ate NOW+60.
  const reread = storesWith(overviewOf([card("c-cas-if", "ifood", "b-cas", { state: "PAUSED", pausedUntil: at(60) }), card("c-cas-99", "ninetynine-food", "b-cas")]), [BRANDS[0]]);
  const twoMinLater = NOW + 2 * 60_000;
  const steps = planPause({ scope: "store", storeId: "b-cas" }, 60, reread, ALL, twoMinLater);
  assert.ok(!steps.some((step) => step.publicId === "c-cas-if"), JSON.stringify(steps));
  // Dentro da folga ainda (4 min) tambem nao; bem mais curta (30 min antes) troca.
  assert.ok(!planPause({ scope: "store", storeId: "b-cas" }, 60, reread, ALL, NOW + OWNER_PAUSE_OVERRIDE_SLACK_MS - 60_000).some((step) => step.publicId === "c-cas-if"));
  assert.ok(planPause({ scope: "store", storeId: "b-cas" }, 90, reread, ALL, NOW).some((step) => step.kind === "clearInterruptions" && step.publicId === "c-cas-if"));
});

test("intencao nova calcula plano novo; o plano guarda o que a tela espera ver (pega expectativa recalculada com a releitura)", () => {
  const stores = threeStepStores();
  const plan = intentPlan({ action: "pause", target: { scope: "store", storeId: "b-cas" }, minutes: 60, stores, permissions: ALL, nowMs: NOW });
  // O iFood da Caseritta conta como FECHADO (uma das lojas fechou): nao entra.
  assert.deepEqual(plan.expected.map((e) => e.channel), ["online", "ninetynine"]);
  const reopen = intentPlan({ action: "reopen", target: { scope: "store", storeId: "b-cas" }, stores, permissions: ALL, nowMs: NOW });
  assert.ok(reopen.minutes === 0 && reopen.steps[0].kind === "brandPause" && reopen.steps[0].body.minutes === 0);
});

/* ---------------------------------------------------------------- falhas */

test("falhas: 403, 409 (e os codigos), 429, limite da 99Food e rede (pega mensagem generica para tudo)", () => {
  assert.ok(errorKind({ status: 403 }) === "forbidden");
  assert.ok(errorKind({ status: 409, payload: { code: "BRAND_OFFLINE" } }) === "brandOffline");
  assert.ok(errorKind({ status: 409, payload: { code: "CHANNEL_MERCHANT_PAUSE_UNCONFIRMED" } }) === "unconfirmed");
  assert.ok(errorKind({ status: 409 }) === "conflict");
  assert.ok(errorKind({ status: 429 }) === "rateLimit");
  assert.ok(errorKind({ status: 400, payload: { code: "NINETYNINE_FOOD_RATE_LIMIT" } }) === "partnerRate");
  assert.ok(errorKind({ status: 0, kind: "network" }) === "network");
  assert.ok(errorKind(new TypeError("Failed to fetch")) === "network");
  assert.ok(errorKind({ status: 500 }) === "other");
});

/* -------------------------------------------------------------- catalogo */

test("toda chave que o modelo devolve existe nos DOIS catalogos (pega chave crua na tela)", () => {
  const read = (lang) => readFileSync(fileURLToPath(new URL(`../i18n/locales/parts/${lang}.ownerStores.ts`, import.meta.url)), "utf8").replace(/\r\n/g, "\n");
  const catalog = (lang) => {
    const keys = new Set();
    const stack = [];
    for (const match of read(lang).matchAll(/^(\s+)([A-Za-z]+):/gm)) {
      const depth = match[1].length / 2 - 1;
      stack.length = depth;
      stack[depth] = match[2];
      keys.add(stack.join("."));
    }
    return keys;
  };
  const pt = catalog("pt-BR");
  const en = catalog("en-US");
  assert.deepEqual([...en].sort(), [...pt].sort());
  const emitted = [
    "owner.stores.line.openAll", "owner.stores.line.openOnline", "owner.stores.line.pausedUntilToday",
    "owner.stores.line.pausedUntilTomorrow", "owner.stores.line.pausedUntilDate", "owner.stores.line.pausedByYou",
    "owner.stores.line.pausedOne", "owner.stores.line.pausedMany", "owner.stores.line.closedOne", "owner.stores.line.closedMany",
    "owner.stores.line.unknownOne", "owner.stores.line.unknownMany", "owner.stores.line.stopped", "owner.stores.line.updating",
    "owner.stores.channel.open", "owner.stores.channel.untilToday", "owner.stores.channel.untilTomorrow",
    "owner.stores.channel.untilDate", "owner.stores.channel.paused", "owner.stores.channel.closed",
    "owner.stores.channel.unknown", "owner.stores.channel.missing", "owner.stores.channel.updating",
    "owner.stores.note.readOnly", "owner.stores.note.noChannelPermission",
    "owner.stores.note.noCapability", "owner.stores.note.hint",
    "owner.stores.channel.offline", "owner.stores.channel.stillPaused", "owner.stores.channel.stillClosed", "owner.stores.channel.stillOpen",
    "owner.stores.line.offline", "owner.stores.whyLine", "owner.stores.sheet.done.reopened", "owner.stores.sheet.done.pauseRemoved",
    ...["notReopened", "notPaused"].flatMap((k) => ["online", "ifood", "ninetynine", "many"].map((c) => `owner.stores.line.${k}.${c}`)),
    ...["closed", "error", "warning", "notLive", "unavailable", "empty", "none", "code"].map((k) => `owner.stores.reason.${k}`),
    ...["forbidden", "conflict", "brandOffline", "unconfirmed", "overlap", "rateLimit", "partnerRate", "outdated", "network", "other"].map((k) => `owner.stores.error.${k}`),
  ];
  for (const key of emitted) assert.ok(pt.has(key), `falta no catalogo: ${key}`);
});
