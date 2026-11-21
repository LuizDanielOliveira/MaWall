import assert from "node:assert/strict";
import test from "node:test";

import {
  acknowledgeFailure,
  alertAdvice,
  acknowledgedLocally,
  alertAge,
  alertBuckets,
  alertCardText,
  alertCare,
  alertClock,
  alertFacts,
  alertInLens,
  alertProduct,
  alertScopeName,
  countOpenAlerts,
  isActiveAlert,
  openAlertsInLens,
  partnerPauseUntil,
  partnerStoreAction,
  partnerStoreFacts,
  partnerStoreLead,
  resolvedTodayInLens,
  sortAlerts,
} from "./owner-alerts-model.js";
import { pickUrgentAlert } from "./owner-today-model.js";
import {
  isAppleMobile,
  needsIosInstall,
  pushIntent,
  pushStateAfterDisable,
  pushStateAfterEnable,
  pushStateFromCheck,
  pushView,
} from "./owner-push-model.js";

/*
 * O contrato da area AVISOS (e do "Avisar no celular"). Cada teste nomeia o
 * defeito que ele pega: um teste que passaria com o codigo errado nao prova
 * nada. Dados pequenos; nenhuma comparacao de objeto grande.
 */

const NOW = Date.parse("2026-11-20T23:30:00.000Z"); // 20:30 em Sao Paulo
const SP = "America/Sao_Paulo";
const ago = (minutes) => new Date(NOW - minutes * 60_000).toISOString();
const alert = (fields) => ({
  status: "OPEN",
  severity: "WARNING",
  metadata: null,
  createdAt: ago(5),
  resolvedAt: null,
  acknowledgedBy: null,
  acknowledgedAt: null,
  ...fields,
});
const ids = (list) => list.map((item) => item.id).join(",");

test("aberto = OPEN + ACKNOWLEDGED: assumir nao tira o aviso da conta (sino x Hoje x Abertos)", () => {
  const list = [
    alert({ id: "a", status: "OPEN" }),
    alert({ id: "b", status: "ACKNOWLEDGED" }),
    alert({ id: "c", status: "RESOLVED" }),
    alert({ id: "d", status: "DISMISSED" }),
    alert({ id: "e", status: undefined }),
  ];
  assert.ok(isActiveAlert(list[1]) === true, "assumido continua aberto");
  assert.ok(isActiveAlert(list[2]) === false && isActiveAlert(list[3]) === false);
  assert.ok(isActiveAlert(list[4]) === true, "servidor antigo sem status vale como aberto");
  assert.ok(countOpenAlerts(list, null) === 3, `contou ${countOpenAlerts(list, null)}`);
});

test("os tres numeros batem: sino, filtro Abertos e o 'E mais N' da aba Hoje contam o assumido", () => {
  // Ate 20/11/2026 a aba Hoje lia so OPEN: com 1 aberto e 1 assumido ela dizia
  // "e o unico aviso aberto" enquanto o sino e a folha mostravam 2.
  const list = [
    alert({ id: "a", status: "OPEN", severity: "CRITICAL" }),
    alert({ id: "b", status: "ACKNOWLEDGED" }),
    alert({ id: "c", status: "RESOLVED" }),
  ];
  const pick = pickUrgentAlert(list, null);
  assert.ok(pick.alert.id === "a", "o destaque e quem ainda nao tem ninguem cuidando");
  assert.ok(pick.others + 1 === countOpenAlerts(list, null), `aba Hoje ${pick.others + 1} x sino ${countOpenAlerts(list, null)}`);
  assert.ok(countOpenAlerts(list, null) === 2);
});

test("ordem: critico primeiro, depois o mais recente; nao a ordem do servidor", () => {
  const list = [
    alert({ id: "warn-new", severity: "WARNING", createdAt: ago(1) }),
    alert({ id: "crit-old", severity: "CRITICAL", createdAt: ago(90) }),
    alert({ id: "info", severity: "INFO", createdAt: ago(0) }),
    alert({ id: "crit-new", severity: "CRITICAL", createdAt: ago(3) }),
    alert({ id: "warn-old", severity: "WARNING", createdAt: ago(40) }),
  ];
  assert.ok(ids(sortAlerts(list)) === "crit-new,crit-old,warn-new,warn-old,info", ids(sortAlerts(list)));
});

test("ordem estavel: mesmo instante e mesma gravidade nao trocam de lugar a cada renovacao", () => {
  const a = alert({ id: "b2", createdAt: ago(5) });
  const b = alert({ id: "a1", createdAt: ago(5) });
  assert.ok(ids(sortAlerts([a, b])) === "a1,b2");
  assert.ok(ids(sortAlerts([b, a])) === "a1,b2");
});

test("lente: marca ve os dela e os sem marca ('Toda a casa'); nao os de outra marca", () => {
  const list = [
    alert({ id: "dom", metadata: { brandId: "b-dom" } }),
    alert({ id: "casa", metadata: null }),
    alert({ id: "sab", metadata: { brandId: "b-sab" } }),
    alert({ id: "vazio", metadata: { brandId: "" } }),
  ];
  assert.ok(ids(openAlertsInLens(list, "b-dom").sort((x, y) => x.id.localeCompare(y.id))) === "casa,dom,vazio");
  assert.ok(countOpenAlerts(list, null) === 4, "Todas as marcas ve tudo");
  assert.ok(alertInLens(list[2], "none") === false, "loja principal nao ve aviso de marca");
  assert.ok(alertInLens(list[1], "none") === true);
});

test("filtros e contagens: Criticos e recorte de Abertos; Resolvidos e outra lista", () => {
  const b = alertBuckets({
    active: [
      alert({ id: "c1", severity: "CRITICAL" }),
      alert({ id: "w1" }),
      alert({ id: "c2", severity: "CRITICAL", status: "ACKNOWLEDGED", metadata: { brandId: "b-sab" } }),
    ],
    resolved: [alert({ id: "r1", status: "RESOLVED", resolvedAt: ago(30) })],
    lensBrandId: null,
    now: NOW,
    timeZone: SP,
  });
  assert.ok(b.counts.open === 3 && b.counts.critical === 2 && b.counts.resolved === 1, JSON.stringify(b.counts));
  const lens = alertBuckets({ active: b.open, resolved: [], lensBrandId: "b-dom", now: NOW, timeZone: SP });
  assert.ok(lens.counts.open === 2 && lens.counts.critical === 1, "critico de outra marca nao conta na lente");
  assert.ok(lens.counts.resolved === 0);
});

test("resolvidos de HOJE no fuso da FILIAL, com a virada do dia", () => {
  // 20/11 23:30 UTC = 20:30 em Sao Paulo. 21/11 02:00 UTC = 23:00 do dia 20 la.
  const list = [
    alert({ id: "hoje-cedo", status: "RESOLVED", resolvedAt: "2026-11-20T03:30:00.000Z" }), // 00:30 do dia 20 em SP
    alert({ id: "ontem-tarde", status: "RESOLVED", resolvedAt: "2026-11-20T02:59:00.000Z" }), // 23:59 do dia 19 em SP
    alert({ id: "agora", status: "RESOLVED", resolvedAt: ago(2) }),
    alert({ id: "sem-hora", status: "RESOLVED", resolvedAt: null }),
    alert({ id: "aberto", status: "OPEN", resolvedAt: ago(1) }),
  ];
  assert.ok(ids(resolvedTodayInLens(list, { lensBrandId: null, now: NOW, timeZone: SP })) === "agora,hoje-cedo");
  // Mesmo instante, filial em Lisboa (UTC+0): ja e dia 21 la as 00:10 UTC.
  const lisbon = resolvedTodayInLens(
    [alert({ id: "x", status: "RESOLVED", resolvedAt: "2026-11-20T23:50:00.000Z" })],
    { lensBrandId: null, now: Date.parse("2026-11-21T00:10:00.000Z"), timeZone: "Europe/Lisbon" },
  );
  assert.ok(lisbon.length === 0, "resolvido antes da meia-noite DA FILIAL nao e de hoje");
  const sp = resolvedTodayInLens(
    [alert({ id: "x", status: "RESOLVED", resolvedAt: "2026-11-20T23:50:00.000Z" })],
    { lensBrandId: null, now: Date.parse("2026-11-21T00:10:00.000Z"), timeZone: SP },
  );
  assert.ok(sp.length === 1, "em Sao Paulo ainda e dia 20: entra");
});

test("rotulo de tempo: agora, ha 1 min, ha 59 min, ha 2 h, ha 1 dia; relogio adiantado nao da negativo; data ilegivel some", () => {
  const age = (minutes) => alertAge(ago(minutes), NOW);
  assert.ok(age(0).key === "now");
  assert.ok(age(0.9).key === "now", "menos de um minuto e agora");
  assert.ok(age(1).key === "minutes" && age(1).count === 1);
  assert.ok(age(59).key === "minutes" && age(59).count === 59);
  assert.ok(age(60).key === "hours" && age(60).count === 1);
  assert.ok(age(150).key === "hours" && age(150).count === 2, "2h30 vira ha 2 h, nao 3");
  assert.ok(age(60 * 24).key === "days" && age(60 * 24).count === 1);
  assert.ok(age(-5).key === "now", "aviso no futuro (relogio do aparelho) e agora");
  assert.ok(alertAge("lixo", NOW).key === "unknown", "data ilegivel nao vira ha 20 mil dias");
});

test("a hora em que fechou e a da FILIAL, nao a do aparelho", () => {
  const clock = alertClock("2026-11-20T23:14:00.000Z", { locale: "pt-BR", timeZone: SP });
  assert.ok(clock === "20:14", clock);
  assert.ok(alertClock(null, { locale: "pt-BR", timeZone: SP }) === null);
});

test("marca pelo nome da lista; id desconhecido ou sem marca vira 'Toda a casa' (null), nunca o id cru", () => {
  const brands = [{ id: "b-dom", name: "Dom Vitório" }];
  assert.ok(alertScopeName(alert({ metadata: { brandId: "b-dom" } }), brands) === "Dom Vitório");
  assert.ok(alertScopeName(alert({ metadata: { brandId: "b-x" } }), brands) === null);
  assert.ok(alertScopeName(alert({ metadata: null }), brands) === null);
});

test("depois de assumir: 'voce esta cuidando' com a hora; de outra pessoa, o nome so se souber", () => {
  const mine = acknowledgedLocally(alert({ id: "a" }), "u1", NOW);
  assert.ok(mine.status === "ACKNOWLEDGED" && mine.acknowledgedBy === "u1");
  const care = alertCare(mine, "u1");
  assert.ok(care.mine === true && care.at === new Date(NOW).toISOString());
  const other = alertCare(alert({ status: "ACKNOWLEDGED", acknowledgedBy: "u2" }), "u1", [{ id: "u2", name: "Bruna" }]);
  assert.ok(other.mine === false && other.name === "Bruna");
  const unknown = alertCare(alert({ status: "ACKNOWLEDGED", acknowledgedBy: "u3" }), "u1", []);
  assert.ok(unknown.name === null, "sem a lista de nomes nao inventa nome");
  assert.ok(alertCare(alert({ status: "OPEN" }), "u1") === null, "aberto nao tem quem cuide");
});

test("texto do cartao: primeira frase inteira, sem reticencias; sem frase, o texto todo", () => {
  const held =
    "Sabor que Vicia: 2 itens sem produto daqui. O pedido só entra na fila depois do vínculo, e o iFood cancela em 8 minutos.";
  assert.ok(alertCardText(held) === "Sabor que Vicia: 2 itens sem produto daqui.", alertCardText(held));
  assert.ok(alertCardText("Ok. Mesa 4 esperando a conta há 25 minutos.") === "Ok. Mesa 4 esperando a conta há 25 minutos.");
  assert.ok(alertCardText("Valor de R$ 12.50 sem baixa") === "Valor de R$ 12.50 sem baixa", "ponto decimal nao corta");
  assert.ok(!alertCardText(held).includes("…"));
  assert.ok(alertCardText(null) === "");
});

test("foto do produto so com ligacao segura (entity Product + id do cardapio + foto)", () => {
  const products = [
    { id: "p1", imageUrl: "https://x/p1.jpg", name: "Coca-Cola 2 litros" },
    { id: "p2", imageUrl: null, name: "X-Bacon" },
  ];
  assert.ok(alertProduct({ entity: "Product", entityId: "p1" }, products)?.id === "p1");
  assert.ok(alertProduct({ entity: "Product", entityId: "p2" }, products) === null, "sem foto, icone");
  assert.ok(alertProduct({ entity: "Ingredient", entityId: "p1" }, products) === null, "id igual de outra entidade nao liga");
  assert.ok(alertProduct({ entity: "Product", entityId: "p9" }, products) === null);
});

test("fatos do detalhe: so o que o servidor mandou, sem nulo, sem zero de minuto, unidade no estoque", () => {
  const facts = alertFacts({
    status: "OPEN",
    station: "Cozinha",
    elapsedMinutes: 34,
    thresholdMinutes: 25,
    ingredient: null,
    current: 0,
    minimum: 2.5,
    unit: "kg",
    lastErrorCode: "X",
    deadlineAt: "2026-11-20T23:00:00.000Z",
    occupiedMinutes: 0,
  });
  assert.ok(facts.map((fact) => fact.key).join(",") === "station,elapsed,threshold,current,minimum,deadline", facts.map((f) => f.key).join(","));
  assert.ok(facts.find((fact) => fact.key === "current").unit === "kg");
  assert.ok(facts.find((fact) => fact.key === "current").value === 0, "estoque zerado E fato");
  assert.ok(alertFacts(null).length === 0 && alertFacts({ orderCode: "  " }).length === 0);
});

test("falha de 'Estou cuidando' pelo status: rede, 403, 409, ja encerrado (400/404), outro", () => {
  assert.ok(acknowledgeFailure(0) === "network");
  assert.ok(acknowledgeFailure(403) === "forbidden");
  assert.ok(acknowledgeFailure(409) === "conflict");
  assert.ok(acknowledgeFailure(400) === "closed" && acknowledgeFailure(404) === "closed");
  assert.ok(acknowledgeFailure(500) === "generic");
});

test("o que fazer: texto do servidor; o padrao que fala de modulo do painel some; causa encerrada avisa", () => {
  assert.ok(alertAdvice({ conditionActive: true, message: "Confira com a cozinha." }).text === "Confira com a cozinha.");
  assert.ok(alertAdvice({ conditionActive: true, message: "Abra o módulo indicado e conclua a ação operacional." }).text === null);
  const gone = alertAdvice({ conditionActive: false, message: "O ticket já avançou." });
  assert.ok(gone.causeGone === true && gone.text === null);
  assert.ok(alertAdvice(null).text === null);
});

/* ------------------------------------------- loja do parceiro fechada */

const BRANDS = [
  { id: "b-dom", name: "Dom Vitório", logoUrl: "https://x/dom.png" },
  { id: "b-sab", name: "Sabor que Vicia", logoUrl: null },
];
const partner = (metadata, fields = {}) =>
  alert({ id: "ps", type: "PARTNER_STORE_CLOSED", severity: "CRITICAL", metadata, ...fields });

test("loja do parceiro: fechada e em pausa sao estados diferentes; marca com nome e logo da lista", () => {
  const closed = partnerStoreFacts(
    partner({ brandId: "b-dom", provider: "ifood", publicId: "p1", state: "CLOSED", reason: "  Fora da área   de entrega ", pausedUntil: null }),
    BRANDS,
  );
  assert.ok(closed.state === "CLOSED" && closed.channel === "ifood");
  assert.ok(closed.brand?.name === "Dom Vitório" && closed.brand.logoUrl === "https://x/dom.png");
  assert.ok(closed.reason === "Fora da área de entrega", `espaco sobrando: "${closed.reason}"`);
  assert.ok(closed.pausedUntil === null);
  const paused = partnerStoreFacts(
    partner({ brandId: "b-sab", provider: "ninetynine-food", state: "PAUSED", reason: null, pausedUntil: "2026-11-21T01:00:00.000Z" }),
    BRANDS,
  );
  assert.ok(paused.state === "PAUSED" && paused.channel === "food99" && paused.pausedUntil === "2026-11-21T01:00:00.000Z");
  assert.ok(paused.brand?.logoUrl === null, "marca sem logo vira monograma, nao imagem quebrada");
});

test("loja do parceiro com metadata incompleto nao quebra nem mostra 'undefined'", () => {
  for (const metadata of [null, {}, { state: "OUTRO", provider: 42, reason: "   ", pausedUntil: "lixo", brandId: "" }]) {
    const facts = partnerStoreFacts(partner(metadata), BRANDS);
    assert.ok(facts !== null, "o tipo ainda e reconhecido");
    assert.ok(facts.state === null && facts.channel === null && facts.brand === null && facts.brandId === null);
    assert.ok(facts.reason === null && facts.pausedUntil === null);
    assert.ok(!JSON.stringify(facts).includes("undefined"));
  }
  assert.ok(partnerStoreFacts(partner(null), BRANDS).mainStore === false, "sem metadata nao vira 'Loja principal' de chute");
  assert.ok(partnerStoreFacts(partner({ state: "CLOSED" }), BRANDS).mainStore === false);
  assert.ok(partnerStoreFacts(partner({ brandId: null, state: "CLOSED" }), BRANDS).mainStore === true, "brandId null dito pelo servidor = loja principal");
  const unknownBrand = partnerStoreFacts(partner({ brandId: "b-x", state: "CLOSED" }), BRANDS);
  assert.ok(unknownBrand.brandId === "b-x" && unknownBrand.brand === null, "id sem nome na lista nao vira nome cru");
  const noList = partnerStoreFacts(partner({ brandId: "b-dom", state: "CLOSED" }), undefined);
  assert.ok(noList.brand === null, "sem a lista de marcas (sem branch.manage), sem nome");
  const pausedWithoutState = partnerStoreFacts(partner({ state: "CLOSED", pausedUntil: "2026-11-21T01:00:00.000Z" }), BRANDS);
  assert.ok(pausedWithoutState.pausedUntil === null, "fim de pausa so vale em PAUSED");
  assert.ok(partnerStoreFacts(alert({ type: "KITCHEN_TICKET_LATE" }), BRANDS) === null, "outro tipo nao entra");
});

test("topo do detalhe: com motivo no cartao, texto curto por estado (o motivo nao aparece duas vezes); sem motivo, a message do servidor", () => {
  assert.ok(partnerStoreLead(partner({ state: "CLOSED", reason: "Fora da área" })) === "CLOSED");
  assert.ok(partnerStoreLead(partner({ state: "PAUSED", reason: "Pausa no app" })) === "PAUSED");
  assert.ok(partnerStoreLead(partner({ state: "CLOSED", reason: null })) === null, "sem motivo o servidor nao repete nada: vale a message");
  assert.ok(partnerStoreLead(partner({ state: "PAUSED", reason: "   " })) === null, "motivo em branco nao e motivo");
  assert.ok(partnerStoreLead(partner({ reason: "Fora da área" })) === null, "sem estado nao ha texto proprio certo");
  assert.ok(partnerStoreLead(partner(null)) === null);
  assert.ok(partnerStoreLead(alert({ type: "KITCHEN_TICKET_LATE", metadata: { state: "CLOSED", reason: "x" } })) === null, "outro tipo de aviso nunca troca o texto");
});

test("fim da pausa na hora da FILIAL; outro dia leva a data; pausa vencida nao promete hora", () => {
  const region = { locale: "pt-BR", timeZone: SP };
  // NOW = 20:30 do dia 20 em SP. 21/11 01:00 UTC = 22:00 do dia 20 em SP.
  const today = partnerPauseUntil("2026-11-21T01:00:00.000Z", region, NOW);
  assert.ok(today.sameDay === true && today.time === "22:00", JSON.stringify(today));
  const tomorrow = partnerPauseUntil("2026-11-21T13:30:00.000Z", region, NOW);
  assert.ok(tomorrow.sameDay === false && tomorrow.time === "10:30" && tomorrow.date === "21/11", JSON.stringify(tomorrow));
  assert.ok(partnerPauseUntil(ago(1), region, NOW) === null, "pausa que ja acabou");
  assert.ok(partnerPauseUntil(null, region, NOW) === null && partnerPauseUntil("lixo", region, NOW) === null);
});

test("lente numa marca: o aviso da loja e DA marca; o de outra marca sai; sem marca e Toda a casa", () => {
  const list = [
    partner({ brandId: "b-dom", state: "CLOSED" }, { id: "ps-dom" }),
    partner({ brandId: "b-sab", state: "PAUSED" }, { id: "ps-sab" }),
    partner({ brandId: null, state: "CLOSED" }, { id: "ps-casa" }),
    alert({ id: "late" }),
  ];
  assert.ok(ids(openAlertsInLens(list, "b-dom").sort((a, b) => a.id.localeCompare(b.id))) === "late,ps-casa,ps-dom");
  assert.ok(alertScopeName(list[0], BRANDS) === "Dom Vitório" && alertScopeName(list[2], BRANDS) === null);
  assert.ok(alertBuckets({ active: list, resolved: [], lensBrandId: "b-sab", now: NOW, timeZone: SP }).counts.critical === 2, "criticos da Sabor + o da casa");
});

test("'Ver em Lojas': so com settings.view; a lente vai para a marca do aviso quando da para escolher", () => {
  const dom = partner({ brandId: "b-dom", state: "CLOSED" });
  const options = [null, "b-dom", "b-sab", "none"];
  const base = { alert: dom, canStores: true, selectable: true, lensBrandId: null, lensOptionIds: options };
  assert.deepEqual(partnerStoreAction(base), { show: true, selectBrandId: "b-dom" });
  assert.deepEqual(partnerStoreAction({ ...base, canStores: false }), { show: false, selectBrandId: null }, "sem a aba Lojas, sem botao");
  assert.ok(partnerStoreAction({ ...base, lensBrandId: "b-dom" }).selectBrandId === null, "ja esta na marca: nao mexe");
  assert.ok(partnerStoreAction({ ...base, selectable: false }).selectBrandId === null, "sem lente para escolher: so troca de aba");
  assert.ok(partnerStoreAction({ ...base, lensOptionIds: [null, "b-sab"] }).selectBrandId === null, "marca que nao e opcao nao entra na lente");
  assert.ok(partnerStoreAction({ ...base, alert: partner({ brandId: null }) }).selectBrandId === null, "loja principal nao mexe na lente");
  assert.ok(partnerStoreAction({ ...base, alert: alert({ type: "KITCHEN_TICKET_LATE" }) }).show === false, "outro aviso nao ganha o botao");
});

/* ------------------------------------------------------------- push */

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1";
const IPAD_AS_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.5 Safari/605.1.15";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36";

test("iPhone fora da tela inicial pede instalar; instalado, Android e Mac de mesa nao", () => {
  assert.ok(needsIosInstall({ userAgent: IPHONE, standalone: false }) === true);
  assert.ok(needsIosInstall({ userAgent: IPHONE, standalone: true }) === false);
  assert.ok(isAppleMobile({ userAgent: IPAD_AS_MAC, maxTouchPoints: 5 }) === true, "iPad que se diz Mac");
  assert.ok(isAppleMobile({ userAgent: IPAD_AS_MAC, maxTouchPoints: 0 }) === false, "Mac de mesa");
  assert.ok(needsIosInstall({ userAgent: ANDROID, standalone: false }) === false);
});

test("conferencia: o iPhone sem instalar vem ANTES de 'sem suporte' (no Safari o PushManager nem existe)", () => {
  const base = { iosNeedsInstall: false, supported: true, configured: true, canReceive: true, permission: "default" };
  assert.ok(pushStateFromCheck({ ...base, iosNeedsInstall: true, supported: false }) === "ios-install");
  assert.ok(pushStateFromCheck({ ...base, supported: false }) === "unsupported");
  assert.ok(pushStateFromCheck({ ...base, keyFailed: true }) === "check-failed");
  assert.ok(pushStateFromCheck({ ...base, configured: false }) === "unconfigured");
  assert.ok(pushStateFromCheck({ ...base, canReceive: false }) === "no-role");
  assert.ok(pushStateFromCheck({ ...base, permission: "denied" }) === "denied");
});

test("ligado so com as DUAS pontas: inscricao no navegador e aparelho no servidor", () => {
  const base = { iosNeedsInstall: false, supported: true, configured: true, canReceive: true, permission: "granted" };
  assert.ok(pushStateFromCheck({ ...base, subscribed: true, registered: true }) === "on");
  assert.ok(pushStateFromCheck({ ...base, subscribed: true, registered: false }) === "off", "so o navegador: desligado");
  assert.ok(pushStateFromCheck({ ...base, subscribed: false, registered: true }) === "off");
});

test("ligar: negar, fechar o pedido sem responder, falhar e dar certo sao estados diferentes", () => {
  assert.ok(pushStateAfterEnable({ permission: "denied" }) === "denied");
  assert.ok(pushStateAfterEnable({ permission: "default" }) === "dismissed", "fechou o pedido nao e negado");
  assert.ok(pushStateAfterEnable({ permission: "granted", failed: true }) === "error");
  assert.ok(pushStateAfterEnable({ permission: "granted" }) === "on");
  assert.ok(pushStateAfterEnable({ configured: false }) === "unconfigured");
});

test("desligar que falha continua LIGADO (o servidor ainda manda): nunca promete silencio falso", () => {
  assert.ok(pushStateAfterDisable({ failed: true }) === "off-error");
  assert.ok(pushView("off-error").checked === true);
  assert.ok(pushStateAfterDisable({ failed: false }) === "off");
});

test("tela de cada estado: chave so onde ligar e possivel; erro deixa a chave para tentar de novo", () => {
  for (const state of ["ios-install", "unsupported", "unconfigured", "no-role", "denied", "checking"]) {
    assert.ok(pushView(state).toggle === false, `${state} sem chave morta`);
  }
  assert.ok(pushView("check-failed").retry === true && pushView("check-failed").toggle === false);
  assert.ok(pushView("error").toggle === true && pushView("error").checked === false);
  assert.ok(pushView("busy").busy === true && pushView("busy").checked === true);
  assert.ok(pushView("disabling").checked === false && pushView("disabling").busy === true);
  assert.ok(pushView("ios-install").howKey === "iosHow" && pushView("denied").howKey === "deniedHow");
  const keys = new Set(["checking", "ios-install", "unsupported", "check-failed", "unconfigured", "no-role", "denied", "off", "on", "asking", "busy", "disabling", "dismissed", "error", "off-error"].map((state) => pushView(state).messageKey));
  assert.ok(keys.size === 15, `cada estado com frase propria (${keys.size})`);
});

test("idempotencia da inscricao: mesma chave na nova tentativa do MESMO aparelho; endpoint novo, chave nova", () => {
  let n = 0;
  const make = () => `k${(n += 1)}`;
  const first = pushIntent(null, "https://push/a", make);
  const retry = pushIntent(first, "https://push/a", make);
  assert.ok(retry.key === first.key && first.key === "k1");
  const other = pushIntent(retry, "https://push/b", make);
  assert.ok(other.key === "k2");
});
