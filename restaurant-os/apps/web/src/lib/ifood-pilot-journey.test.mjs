import assert from "node:assert/strict";
import test from "node:test";
import {
  PILOT_SYNC_FRESH_MS,
  ifoodPilotJourney,
} from "./ifood-pilot-journey.js";

/*
 * PASSO A PASSO DO PILOTO DO IFOOD (25/09/2026).
 *
 * O dono do restaurante le este passo a passo para saber o que falta e quem
 * faz. Por isso cada passo so fica "feito" com um fato do sistema, e
 * "recebendo pedidos" exige leitura recente do iFood: conexao viva sem essa
 * prova e "aguardando", nunca "feito".
 */

const NOW = Date.parse("2026-09-25T15:00:00.000Z");
const minutesAgo = (minutes) => new Date(NOW - minutes * 60_000).toISOString();

const draft = (overrides = {}) => ({
  publicId: "conn-1",
  provider: "ifood",
  adapterVersion: 2,
  executionRevision: 3,
  reconciliationRevision: 1,
  displayName: "Loja piloto",
  mode: "READ_ONLY",
  status: "DRAFT",
  externalAccountRef: null,
  lastHealthAt: null,
  lastSuccessfulSyncAt: null,
  lastErrorCode: null,
  hasSecret: true,
  config: { merchantId: "5b2b0f2e-1111-4a4a-9c9c-222233334444" },
  ...overrides,
});

const policy = (overrides = {}) => ({
  entityType: "ORDER",
  isDefault: false,
  authorityMode: "RESTAURANT_OS_SOR",
  ownsOrderLifecycle: true,
  ownsStockEffects: false,
  ownsKitchenTickets: true,
  ownsBilling: false,
  ownsFiscal: false,
  reason: "Piloto de pedidos",
  decidedBy: "u-1",
  decidedByName: "Dono",
  decidedAt: minutesAgo(30),
  updatedAt: minutesAgo(30),
  effects: {
    mayMirror: true,
    mayMaterializeOrder: true,
    mayApplyStockEffects: false,
    mayCreateKitchenTickets: true,
    mayCreateBilling: false,
    mayIssueFiscal: false,
    mayCommandProvider: true,
    decisionReason: "authority_restaurant_os_sor",
  },
  ...overrides,
});

const links = ({ linked = 2, held = 0, truncated = false } = {}) => ({
  connection: { publicId: "conn-1", status: "DRAFT", executionRevision: 3 },
  products: [
    {
      id: "p1",
      name: "Coca",
      sku: null,
      isActive: true,
      hasKitchenStation: true,
      link: null,
    },
    {
      id: "p2",
      name: "X-Burger",
      sku: null,
      isActive: true,
      hasKitchenStation: true,
      link: null,
    },
    {
      id: "p3",
      name: "Suco",
      sku: null,
      isActive: true,
      hasKitchenStation: true,
      link: null,
    },
    {
      id: "p4",
      name: "Antigo",
      sku: null,
      isActive: false,
      hasKitchenStation: false,
      link: null,
    },
  ],
  truncated,
  otherLinks: [],
  held: [],
  summary: { linked, held },
});

const stateOf = (journey) =>
  Object.fromEntries(journey.steps.map((step) => [step.key, step.state]));
const hintOf = (journey, key) =>
  journey.steps.find((step) => step.key === key).hint;

test("os seis passos, em ordem, cada um com quem faz e o titulo", () => {
  const journey = ifoodPilotJourney({ connection: draft(), now: NOW });
  assert.deepEqual(
    journey.steps.map((step) => step.key),
    ["store", "authorization", "authority", "menu", "release", "orders"],
  );
  assert.deepEqual(
    journey.steps.map((step) => step.owner),
    ["you", "store", "you", "you", "mawall", "auto"],
  );
  assert.deepEqual(
    journey.steps.map((step) => step.title),
    [
      "savedStep",
      "accessStep",
      "journey.authority.title",
      "journey.menu.title",
      "journey.release.title",
      "ordersStep",
    ],
  );
  assert.equal(journey.total, 6);
});

test("loja recem-cadastrada: o proximo passo e a loja aprovar o MaWall", () => {
  const journey = ifoodPilotJourney({ connection: draft(), now: NOW });
  assert.deepEqual(stateOf(journey), {
    store: "done",
    authorization: "current",
    authority: "unknown",
    menu: "unknown",
    release: "todo",
    orders: "todo",
  });
  assert.equal(journey.done, 1);
  assert.equal(journey.next, "authorization");
  assert.equal(
    hintOf(journey, "authorization"),
    "journey.authorization.pending",
  );
  // Sem o piloto ligado, autoridade e cardapio dizem por que nao aparecem; com
  // o piloto e outro perfil, dizem onde e por quem se faz.
  assert.equal(hintOf(journey, "authority"), "journey.pilotOff");
  assert.equal(
    hintOf(
      ifoodPilotJourney({ connection: draft(), ordersPilot: true, now: NOW }),
      "menu",
    ),
    "journey.elsewhere",
  );
});

test("sem o ID da loja, o primeiro passo volta a ser seu", () => {
  const journey = ifoodPilotJourney({
    connection: draft({ config: { merchantId: "  " } }),
    now: NOW,
  });
  assert.equal(stateOf(journey).store, "current");
  assert.equal(hintOf(journey, "store"), "journey.store.missing");
  assert.equal(journey.next, "store");
});

test("a verificacao desta sessao vale para a revisao que ela conferiu", () => {
  const ok = ifoodPilotJourney({
    connection: draft({ lastErrorCode: "IFOOD_MERCHANT_NOT_OWNED" }),
    check: { ok: true, revision: 3 },
    now: NOW,
  });
  assert.equal(ok.steps[1].state, "done");
  assert.equal(ok.steps[1].hint, "accessChecked");

  // Revisao velha (credencial trocada depois): nao prova nada, vale o gravado.
  const stale = ifoodPilotJourney({
    connection: draft({ lastErrorCode: "IFOOD_MERCHANT_NOT_OWNED" }),
    check: { ok: true, revision: 2 },
    now: NOW,
  });
  assert.equal(stale.steps[1].state, "blocked");
  assert.equal(stale.steps[1].hint, "journey.authorization.notOwned");
  assert.equal(stale.steps[1].values.code, "IFOOD_MERCHANT_NOT_OWNED");

  const refused = ifoodPilotJourney({
    connection: draft({ lastHealthAt: minutesAgo(60) }),
    check: { ok: false, revision: 3, code: "IFOOD_MERCHANT_PROBE_FAILED" },
    now: NOW,
  });
  assert.equal(refused.steps[1].state, "blocked");
  assert.equal(refused.steps[1].hint, "journey.authorization.probeFailed");

  // Outro codigo: o texto generico, com o codigo.
  const other = ifoodPilotJourney({
    connection: draft({ lastErrorCode: "IFOOD_AUTH_FAILED" }),
    now: NOW,
  });
  assert.equal(other.steps[1].hint, "journey.authorization.failed");
  assert.equal(other.steps[1].values.code, "IFOOD_AUTH_FAILED");
});

test("sem sessao, vale o que a conexao gravou na ultima verificacao", () => {
  const stored = ifoodPilotJourney({
    connection: draft({ lastHealthAt: minutesAgo(90) }),
    now: NOW,
  });
  assert.equal(stored.steps[1].state, "done");
  assert.equal(stored.steps[1].hint, "journey.authorization.stored");
  assert.deepEqual(stored.steps[1].values, { at: minutesAgo(90) });

  const failed = ifoodPilotJourney({
    connection: draft({
      lastHealthAt: minutesAgo(5),
      lastErrorCode: "IFOOD_MERCHANT_NOT_OWNED",
    }),
    now: NOW,
  });
  assert.equal(failed.steps[1].state, "blocked");
  assert.equal(failed.next, "authorization");
});

test("modulo Merchant recusado: o acesso espera o grant em vez de travar", () => {
  // Nesta sessao, pelo codigo do Verificar acesso.
  const now = ifoodPilotJourney({
    connection: draft(),
    check: { ok: false, revision: 3, code: "IFOOD_MERCHANT_MODULE_REFUSED" },
    now: NOW,
  });
  assert.equal(now.steps[1].state, "waiting");
  assert.equal(now.steps[1].hint, "journey.authorization.moduleRefused");
  assert.deepEqual(now.steps[1].values, {
    code: "IFOOD_MERCHANT_MODULE_REFUSED",
  });
  assert.equal(now.next, "authorization");

  // Depois da releitura, gravado na conexao.
  const stored = ifoodPilotJourney({
    connection: draft({
      lastHealthAt: minutesAgo(5),
      lastErrorCode: "IFOOD_MERCHANT_MODULE_REFUSED",
    }),
    now: NOW,
  });
  assert.equal(stored.steps[1].state, "waiting");
  assert.equal(stored.steps[1].hint, "journey.authorization.moduleRefused");

  // A loja ainda nao autorizou: isso trava, e e com a loja.
  const notAuthorized = ifoodPilotJourney({
    connection: draft({ lastErrorCode: "IFOOD_MERCHANT_NOT_AUTHORIZED" }),
    now: NOW,
  });
  assert.equal(notAuthorized.steps[1].state, "blocked");
  assert.equal(
    notAuthorized.steps[1].hint,
    "journey.authorization.notAuthorized",
  );
  assert.equal(notAuthorized.steps[1].owner, "store");
});

test("a primeira leitura do iFood confirma a loja acima de qualquer sondagem", () => {
  const confirmed = ifoodPilotJourney({
    connection: draft({
      status: "ACTIVE",
      lastErrorCode: "IFOOD_MERCHANT_MODULE_REFUSED",
      merchantAuthorizationConfirmedAt: minutesAgo(3),
    }),
    check: { ok: false, revision: 3, code: "IFOOD_MERCHANT_MODULE_REFUSED" },
    now: NOW,
  });
  assert.equal(confirmed.steps[1].state, "done");
  assert.equal(confirmed.steps[1].hint, "journey.authorization.confirmed");
  assert.deepEqual(confirmed.steps[1].values, { at: minutesAgo(3) });

  // `null` (backend anterior ou antes da leitura) nao confirma nada.
  const before = ifoodPilotJourney({
    connection: draft({ merchantAuthorizationConfirmedAt: null }),
    now: NOW,
  });
  assert.equal(before.steps[1].state, "current");
});

test("quem cuida do pedido: padrao pede decisao, e so abrir o pedido aqui conta", () => {
  const fresh = ifoodPilotJourney({
    connection: draft(),
    authority: policy({ isDefault: true }),
    now: NOW,
  });
  assert.equal(stateOf(fresh).authority, "current");

  const mirrorOnly = ifoodPilotJourney({
    connection: draft(),
    authority: policy({
      effects: { ...policy().effects, mayMaterializeOrder: false },
    }),
    now: NOW,
  });
  assert.equal(stateOf(mirrorOnly).authority, "blocked");
  assert.equal(mirrorOnly.steps[2].hint, "journey.authority.blocked");

  const noKitchen = ifoodPilotJourney({
    connection: draft(),
    authority: policy({
      effects: { ...policy().effects, mayCreateKitchenTickets: false },
    }),
    now: NOW,
  });
  assert.equal(stateOf(noKitchen).authority, "done");
  assert.equal(noKitchen.steps[2].hint, "journey.authority.doneNoKitchen");
  assert.equal(
    ifoodPilotJourney({ connection: draft(), authority: policy(), now: NOW })
      .steps[2].hint,
    "journey.authority.done",
  );
});

test("cardapio: item retido trava mesmo com vinculos, e o total conta so os ativos", () => {
  const held = ifoodPilotJourney({
    connection: draft(),
    links: links({ linked: 3, held: 2 }),
    now: NOW,
  });
  assert.equal(stateOf(held).menu, "blocked");
  assert.equal(held.steps[3].hint, "journey.menu.held");
  assert.deepEqual(held.steps[3].values, { count: 2 });

  const empty = ifoodPilotJourney({
    connection: draft(),
    links: links({ linked: 0 }),
    now: NOW,
  });
  assert.equal(stateOf(empty).menu, "current");

  const ready = ifoodPilotJourney({
    connection: draft(),
    links: links({ linked: 2 }),
    now: NOW,
  });
  assert.equal(stateOf(ready).menu, "done");
  assert.equal(ready.steps[3].hint, "journey.menu.done");
  assert.deepEqual(ready.steps[3].values, { linked: 2, total: 3 });

  // Lista cortada: o total nao e conhecido, e o passo nao inventa um.
  const truncated = ifoodPilotJourney({
    connection: draft(),
    links: links({ linked: 2, truncated: true }),
    now: NOW,
  });
  assert.equal(truncated.steps[3].hint, "journey.menu.linked");
  assert.deepEqual(truncated.steps[3].values, { count: 2 });
});

test("a liberacao so espera o MaWall quando os passos da loja estao prontos", () => {
  const partial = ifoodPilotJourney({
    connection: draft({ lastHealthAt: minutesAgo(10) }),
    authority: policy(),
    links: links({ linked: 0 }),
    now: NOW,
  });
  assert.equal(stateOf(partial).release, "todo");

  const ready = ifoodPilotJourney({
    connection: draft({ lastHealthAt: minutesAgo(10) }),
    authority: policy(),
    links: links({ linked: 2 }),
    now: NOW,
  });
  assert.equal(stateOf(ready).release, "waiting");
  assert.equal(ready.next, "release");
  assert.equal(ready.steps[4].owner, "mawall");

  // Sem ler autoridade e cardapio (outro perfil), nao da para afirmar que a
  // loja terminou: a liberacao nao vira "esperando o MaWall".
  const unread = ifoodPilotJourney({
    connection: draft({ lastHealthAt: minutesAgo(10) }),
    now: NOW,
  });
  assert.equal(stateOf(unread).release, "todo");

  // Modulo Merchant recusado com o resto pronto: e o MaWall que confirma a
  // loja no grant, entao a liberacao ja espera por ele.
  const moduleRefused = ifoodPilotJourney({
    connection: draft({
      lastHealthAt: minutesAgo(10),
      lastErrorCode: "IFOOD_MERCHANT_MODULE_REFUSED",
    }),
    authority: policy(),
    links: links({ linked: 2 }),
    now: NOW,
  });
  assert.deepEqual(stateOf(moduleRefused), {
    store: "done",
    authorization: "waiting",
    authority: "done",
    menu: "done",
    release: "waiting",
    orders: "todo",
  });
  // ... mas nao antes de a loja terminar o cardapio.
  const moduleRefusedPartial = ifoodPilotJourney({
    connection: draft({ lastErrorCode: "IFOOD_MERCHANT_MODULE_REFUSED" }),
    authority: policy(),
    links: links({ linked: 0 }),
    now: NOW,
  });
  assert.equal(stateOf(moduleRefusedPartial).release, "todo");
  // Acesso travado (loja nao autorizou) nunca deixa a liberacao esperar.
  const blocked = ifoodPilotJourney({
    connection: draft({ lastErrorCode: "IFOOD_MERCHANT_NOT_AUTHORIZED" }),
    authority: policy(),
    links: links({ linked: 2 }),
    now: NOW,
  });
  assert.equal(stateOf(blocked).release, "todo");
});

test("recebendo pedidos exige leitura recente; viva sem leitura e aguardando", () => {
  const active = (lastSuccessfulSyncAt) =>
    ifoodPilotJourney({
      connection: draft({ status: "ACTIVE", lastSuccessfulSyncAt }),
      now: NOW,
    });

  assert.equal(stateOf(active(minutesAgo(1))).orders, "done");
  assert.equal(
    stateOf(active(new Date(NOW - PILOT_SYNC_FRESH_MS).toISOString())).orders,
    "done",
  );
  assert.equal(active(minutesAgo(1)).steps[5].hint, "journey.orders.done");
  const stale = active(minutesAgo(20));
  assert.equal(stateOf(stale).orders, "waiting");
  assert.equal(stale.steps[5].hint, "journey.orders.stale");
  assert.equal(stale.steps[5].values.at, minutesAgo(20));
  const never = active(null);
  assert.equal(stateOf(never).orders, "waiting");
  assert.equal(never.steps[5].hint, "journey.orders.waiting");

  const degraded = ifoodPilotJourney({
    connection: draft({
      status: "DEGRADED",
      lastSuccessfulSyncAt: minutesAgo(1),
    }),
    now: NOW,
  });
  assert.equal(stateOf(degraded).orders, "blocked");
  assert.equal(degraded.steps[5].hint, "journey.orders.degraded");

  const paused = ifoodPilotJourney({
    connection: draft({ status: "PAUSED" }),
    now: NOW,
  });
  assert.equal(stateOf(paused).orders, "blocked");
  assert.equal(paused.steps[5].hint, "journey.orders.paused");
  // Rascunho: antes da liberacao, sem afirmar nada sobre pedidos.
  assert.equal(
    ifoodPilotJourney({ connection: draft(), now: NOW }).steps[5].hint,
    "ordersHint",
  );
});

test("conexao viva: acesso e liberacao feitos pelo proprio estado", () => {
  const journey = ifoodPilotJourney({
    connection: draft({
      status: "ACTIVE",
      lastSuccessfulSyncAt: minutesAgo(1),
    }),
    authority: policy(),
    links: links({ linked: 3 }),
    now: NOW,
  });
  assert.deepEqual(stateOf(journey), {
    store: "done",
    authorization: "done",
    authority: "done",
    menu: "done",
    release: "done",
    orders: "done",
  });
  assert.equal(journey.done, 6);
  assert.equal(journey.next, null);
});
