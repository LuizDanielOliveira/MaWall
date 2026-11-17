import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { catalogValue, loadCatalogWithParts } from "./locale-catalog.mjs";
import {
  initPtBrI18n,
  registerTsxHooks,
  staticMarkup,
} from "./testing/mount-tsx.mjs";

/*
 * O AVISO AO PARCEIRO COM O ARTIGO DELE (15/11/2026, achado na onda D-2).
 *
 * O detalhe de Pedidos e o passe do KDS diziam os textos de canal pelo
 * `partnerTranslator`/`kdsPartnerTranslator`, que so trocam "iFood" por
 * "99Food": num pedido da 99Food saia o artigo do iFood (masculino) no aviso
 * do pronto e da saida para entrega. O dono quer sempre "a 99Food". Agora
 * esses textos tem chave propria da 99Food, nas partes da rota
 * (`parts/<idioma>.ordersQueue.ts` e `parts/<idioma>.kds.ts`), escolhida pela
 * origem/fonte do pedido.
 *
 * Provas:
 * 1. Pedidos: o `t` que o detalhe monta (`partnerTranslator` sobre
 *    `partnerNoticeTranslator`), avaliado com o catalogo REAL da rota (nucleo
 *    + parte), devolve para a 99Food frases sem "iFood" e sem "o 99Food", e
 *    para o iFood exatamente as frases de hoje, palavra por palavra.
 * 2. Pedidos: toda chave do pronto e da saida que o detalhe pede e que cita o
 *    iFood tem a chave da 99Food (cobertura: texto novo com "iFood" nesses
 *    blocos reprova aqui).
 * 3. KDS: o passe e o foco MONTADOS, com o pedido da 99Food e o do iFood, nos
 *    tres estados do botao (avisar, avisando, avisado).
 * 4. Os textos novos cabem em 80 caracteres e existem nos dois idiomas.
 */
registerTsxHooks({
  stubs: {
    "/app/use-branch-settings-context.ts":
      'export function useBranchSettingsContext() { return { regionalization: { locale: "pt-BR", timeZone: "America/Sao_Paulo" }, settings: null, isLoading: false, isRegionalizationLoading: false }; }',
    "/lib/api.ts":
      "export const api = {}; export class ApiError extends Error {}",
    "/components/documents/PrintButton.tsx":
      "export function PrintButton() { return null; }",
  },
});

const { partnerTranslator } = await import("./channel-origin.js");
const {
  NINETYNINE_FOOD_NOTICE_KEYS,
  partnerNoticeKey,
  partnerNoticeTranslator,
} = await import("../components/orders/orders-queue-locale.ts");
const { createElement } = await import("react");
const { needsChannelReadySignal } = await import("../kds/kds-model.ts");
const { KdsPassView } = await import("../kds/KdsPassView.tsx");
const { KdsFocusView } = await import("../kds/KdsFocusView.tsx");

// Arvore CRLF (checkout do Windows): o fonte e lido em LF.
const read = (path) =>
  readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

const LOCALES = ["pt-BR", "en-US"];
/**
 * O catalogo que a rota de Pedidos e a Cozinha veem (nucleo + partes) e o
 * nucleo sozinho. COPIAS, lidas antes de o i18next do teste receber as
 * partes: o nucleo daqui nunca ganha chave de parte por tabela.
 */
const catalogs = {};
const cores = {};
for (const locale of LOCALES) {
  catalogs[locale] = await loadCatalogWithParts(locale, ["ordersQueue", "kds"]);
  cores[locale] = structuredClone(
    (await import(`../i18n/locales/${locale}.ts`)).default,
  );
}
await initPtBrI18n();

/** O `t` do catalogo: a frase, ou a propria chave quando ela nao existe. */
function catalogT(locale) {
  return (key) => {
    const value = catalogValue(catalogs[locale], key);
    return typeof value === "string" ? value : key;
  };
}

/** O `t` que o detalhe do pedido monta (`OrderDetailPanel.tsx`). */
function detailT(locale, origin) {
  return partnerTranslator(
    partnerNoticeTranslator(catalogT(locale), origin),
    origin,
  );
}

/*
 * AS FRASES DE HOJE do aviso no detalhe de Pedidos, copiadas do catalogo
 * nucleo antes desta mudanca. O iFood tem de ler exatamente isto.
 */
const ORDERS_TODAY = {
  "pt-BR": {
    "orders.channelReady.button": "Avisar que está pronto",
    "orders.channelReady.sending": "Avisando o iFood...",
    "orders.channelReady.done": "iFood avisado — pedido pronto.",
    "orders.channelReady.error":
      "Não consegui avisar o iFood agora. Tente de novo.",
    "orders.channelCard.readyHintCourier":
      "Avisa o iFood que o pedido já pode ser coletado pelo entregador.",
    "orders.channelCard.readyHintCustomer":
      "Avisa o cliente, pelo iFood, que o pedido está pronto.",
    "orders.channelDispatch.button": "Saiu para entrega",
    "orders.channelDispatch.sending": "Avisando o iFood...",
    "orders.channelDispatch.done": "iFood avisado — saiu para entrega.",
    "orders.channelDispatch.hint":
      "Entrega própria: avisa o iFood que o pedido saiu. Quem despacha pela Central de Rotas não precisa clicar aqui.",
    "orders.channelDispatch.error":
      "Não consegui avisar o iFood agora. Tente de novo.",
    "orders.channelDispatch.alreadyConcluded":
      "O iFood já encerrou este pedido (concluído ou cancelado). Não há mais saída para avisar.",
  },
  "en-US": {
    "orders.channelReady.button": "Notify it's ready",
    "orders.channelReady.sending": "Notifying iFood...",
    "orders.channelReady.done": "iFood notified — order ready.",
    "orders.channelReady.error": "Could not notify iFood right now. Try again.",
    "orders.channelCard.readyHintCourier":
      "Tells iFood the order is ready for the courier to collect.",
    "orders.channelCard.readyHintCustomer":
      "Tells the customer, through iFood, that the order is ready.",
    "orders.channelDispatch.button": "Out for delivery",
    "orders.channelDispatch.sending": "Notifying iFood...",
    "orders.channelDispatch.done": "iFood notified — out for delivery.",
    "orders.channelDispatch.hint":
      "Own delivery: tells iFood the order left. Dispatching from the Routes Center already does this.",
    "orders.channelDispatch.error":
      "Could not notify iFood right now. Try again.",
    "orders.channelDispatch.alreadyConcluded":
      "iFood has already closed this order (concluded or cancelled). There is no dispatch left to report.",
  },
};
const ORDERS_KEYS = Object.keys(ORDERS_TODAY["pt-BR"]);

/** As frases que o dono citou, palavra por palavra. */
const NINETYNINE_FOOD_OWNER = {
  "orders.channelReady.sending": "Avisando a 99Food…",
  "orders.channelReady.done": "99Food avisada — pedido pronto.",
  "orders.channelReady.error":
    "Não consegui avisar a 99Food agora. Tente de novo.",
};

/** O artigo do iFood (masculino) colado na 99Food: "o", "do", "ao", "pelo"... */
const WRONG_ARTICLE = "o 99Food";

function assertNinetyNineFoodPhrase(locale, where, text) {
  assert.ok(typeof text === "string" && text.length > 0, `${where}: sem texto`);
  assert.ok(!text.includes("iFood"), `${where}: cita o iFood ("${text}")`);
  if (locale === "pt-BR") {
    assert.ok(
      !text.includes(WRONG_ARTICLE),
      `${where}: artigo do iFood na 99Food ("${text}")`,
    );
  }
}

test("Pedidos: o iFood le exatamente as frases de hoje, e o tradutor dele e o proprio t", () => {
  for (const locale of LOCALES) {
    const plain = catalogT(locale);
    for (const origin of ["IFOOD", null, undefined, "PUBLIC_LINK", "INTERNAL"]) {
      assert.ok(
        partnerNoticeTranslator(plain, origin) === plain,
        `${String(origin)}: o tradutor do aviso nao devolveu o proprio t`,
      );
      for (const key of NINETYNINE_FOOD_NOTICE_KEYS) {
        assert.equal(partnerNoticeKey(key, origin), key, `${String(origin)} ${key}`);
      }
    }
    const ifood = detailT(locale, "IFOOD");
    for (const key of ORDERS_KEYS) {
      assert.equal(ifood(key), ORDERS_TODAY[locale][key], `${locale} ${key}`);
    }
  }
});

test("Pedidos: na 99Food nenhuma frase do pronto e da saida cita o iFood nem diz 'o 99Food'", () => {
  for (const locale of LOCALES) {
    const ninety = detailT(locale, "NINETYNINE_FOOD");
    for (const key of ORDERS_KEYS) {
      const text = ninety(key);
      assert.notEqual(text, key, `${locale} ${key}: chave crua na tela`);
      assertNinetyNineFoodPhrase(locale, `${locale} ${key}`, text);
      // Onde a frase do iFood diz o parceiro, a da 99Food diz o nome dela.
      if (ORDERS_TODAY[locale][key].includes("iFood")) {
        assert.ok(text.includes("99Food"), `${locale} ${key}: nao diz 99Food ("${text}")`);
      }
    }
  }
  const pt = detailT("pt-BR", "NINETYNINE_FOOD");
  for (const [key, phrase] of Object.entries(NINETYNINE_FOOD_OWNER)) {
    assert.equal(pt(key), phrase, key);
  }
  // Os botoes sem o nome do parceiro seguem iguais nos dois.
  assert.equal(pt("orders.channelReady.button"), "Avisar que está pronto");
  assert.equal(pt("orders.channelDispatch.button"), "Saiu para entrega");
});

test("Pedidos: a chave da 99Food e a do nucleo debaixo de orders.ninetyNineFood, so na parte da rota", () => {
  for (const locale of LOCALES) {
    for (const key of NINETYNINE_FOOD_NOTICE_KEYS) {
      const mapped = partnerNoticeKey(key, "NINETYNINE_FOOD");
      assert.equal(mapped, key.replace(/^orders\./, "orders.ninetyNineFood."));
      assert.equal(
        typeof catalogValue(catalogs[locale], mapped),
        "string",
        `${locale} sem ${mapped}`,
      );
      // A chave do nucleo continua la: o iFood le dela.
      assert.equal(typeof catalogValue(cores[locale], key), "string", `${locale} ${key}`);
    }
    // O nucleo pesa no fecho de entrada: o texto novo nunca vai para ele.
    assert.equal(
      catalogValue(cores[locale], "orders.ninetyNineFood"),
      undefined,
      `${locale}: a 99Food entrou no catalogo nucleo`,
    );
    // Nem chave sobrando no ramo da 99Food (texto sem uso).
    const branch = catalogValue(catalogs[locale], "orders.ninetyNineFood");
    const leaves = [];
    const walk = (node, prefix) => {
      for (const [name, value] of Object.entries(node)) {
        if (value !== null && typeof value === "object") walk(value, `${prefix}.${name}`);
        else leaves.push(`${prefix}.${name}`);
      }
    };
    walk(branch, "orders.ninetyNineFood");
    assert.deepEqual(
      leaves.sort(),
      NINETYNINE_FOOD_NOTICE_KEYS.map((key) =>
        partnerNoticeKey(key, "NINETYNINE_FOOD"),
      ).sort(),
      `${locale}: o ramo da 99Food e as chaves do tradutor divergem`,
    );
  }
});

test("Pedidos: toda chave do pronto e da saida que cita o iFood tem a chave da 99Food", () => {
  const panel = read("../components/orders/OrderDetailPanel.tsx");
  const gate = read("../components/orders/channel-dispatch-gate.ts");
  // O detalhe monta o `t` com o tradutor do aviso, pela origem do pedido.
  assert.match(
    panel,
    /import \{ partnerNoticeTranslator \} from "\.\/orders-queue-locale";/,
  );
  assert.match(
    panel,
    /const t = partnerTranslator\(\s*partnerNoticeTranslator\(plainT, order\?\.origin\),\s*order\?\.origin,?\s*\);/,
  );
  const asked = new Set();
  for (const source of [panel, gate]) {
    for (const match of source.matchAll(
      /"(orders\.(?:channelReady|channelDispatch)\.\w+|orders\.channelCard\.readyHint\w+)"/g,
    )) {
      asked.add(match[1]);
    }
  }
  // A varredura enxerga os dois blocos (nao passa por olhar o vazio).
  for (const key of [
    "orders.channelReady.sending",
    "orders.channelReady.error",
    "orders.channelCard.readyHintCourier",
    "orders.channelDispatch.done",
    "orders.channelDispatch.alreadyConcluded",
  ]) {
    assert.ok(asked.has(key), `a varredura nao achou ${key}`);
  }
  const covered = new Set(NINETYNINE_FOOD_NOTICE_KEYS);
  for (const key of asked) {
    const today = catalogValue(cores["pt-BR"], key);
    assert.equal(typeof today, "string", `${key} sem texto no nucleo`);
    if (today.includes("iFood")) {
      assert.ok(covered.has(key), `${key} cita o iFood e nao tem a chave da 99Food`);
    }
  }
});

/*
 * KDS MONTADO. O pedido do iFood e o da 99Food chegam ao passe e ao foco com
 * a regra real do aviso (`needsChannelReadySignal`, retirada pronta).
 */
const NOW = Date.now();
const MINUTE = 60_000;

const KDS_TODAY = {
  IFOOD: {
    idle: "Avisar o iFood",
    sending: "Avisando…",
    done: "iFood avisado",
  },
  NINETYNINE_FOOD: {
    idle: "Avisar a 99Food",
    sending: "Avisando…",
    done: "99Food avisada",
  },
};

function readyVm(id, origin) {
  const startedAtMs = NOW - 12 * MINUTE;
  return {
    ticket: {
      id,
      items: [
        {
          id: `ti-${id}`,
          orderItemId: `oi-${id}`,
          orderItem: {
            quantity: 1,
            status: "READY",
            cancelledAt: null,
            product: { name: `Prato ${id}` },
            modifiers: [],
            notes: null,
          },
        },
      ],
      readyAt: new Date(NOW - 2 * MINUTE).toISOString(),
      updatedAt: null,
      createdAt: new Date(startedAtMs).toISOString(),
      order: { origin, channel: "TAKEAWAY", status: "READY" },
    },
    id,
    orderId: `order-${id}`,
    code: `#${id}`,
    tableLabel: `Retirada ${id}`,
    origin: "takeaway",
    source: origin === "NINETYNINE_FOOD" ? "ninetyNineFood" : "ifood",
    waiterName: null,
    stationId: "grill",
    stationName: "Grelha",
    status: "READY",
    priority: false,
    allergy: null,
    changedAfterSend: false,
    prepMinutes: 10,
    startedAtMs,
    deadlineMs: startedAtMs + 10 * MINUTE,
    orderStations: [
      { stationId: "grill", stationName: "Grelha", done: true, active: false },
    ],
    itemCount: 1,
  };
}

function passOrderOf(vm) {
  return {
    orderId: vm.orderId,
    code: vm.code,
    tableLabel: vm.tableLabel,
    origin: vm.origin,
    source: vm.source,
    priority: false,
    allergy: null,
    createdAtMs: NOW - 10 * MINUTE,
    stations: [
      {
        stationId: vm.stationId,
        stationName: vm.stationName,
        done: true,
        active: false,
        vm,
      },
    ],
    doneCount: 1,
    totalCount: 1,
    complete: true,
    channelReady: needsChannelReadySignal(vm.ticket),
  };
}

const STATES = {
  idle: () => ({ signalledOrderIds: new Set(), signallingOrderId: null }),
  sending: (orderId) => ({ signalledOrderIds: new Set(), signallingOrderId: orderId }),
  done: (orderId) => ({ signalledOrderIds: new Set([orderId]), signallingOrderId: null }),
};

/** O texto do botao de aviso no markup (sem o icone). */
function notifyLabels(markup) {
  return [
    ...markup.matchAll(
      /<button[^>]*class="kds-ticket-action action-notify"[^>]*>([\s\S]*?)<\/button>/g,
    ),
  ].map((match) => match[1].replace(/<[^>]+>/g, "").trim());
}

function passMarkup(order, state) {
  return staticMarkup(
    createElement(KdsPassView, {
      orders: [order],
      mode: "integrated",
      demo: false,
      pending: new Map(),
      canDeliver: true,
      canSignalReady: true,
      ...state,
      onSignalReady: () => undefined,
      onRelease: () => undefined,
      onUndo: () => undefined,
      onFocusTicket: () => undefined,
    }),
  );
}

function focusMarkup(vm, order, state) {
  return staticMarkup(
    createElement(KdsFocusView, {
      filtered: [vm],
      passOrders: [order],
      kind: "kitchen",
      mode: "integrated",
      demo: false,
      busyTicketId: null,
      recentIds: new Set(),
      selectedTicketId: null,
      pending: new Map(),
      permissions: { canStart: true, canReady: true, canDeliver: true },
      canSignalReady: true,
      ...state,
      onAction: () => undefined,
      onUndo: () => undefined,
      onItemReady: () => undefined,
      onSelect: () => undefined,
      onOpenDetails: () => undefined,
      onRelease: () => undefined,
      onSignalReady: () => undefined,
      onFocusTicket: () => undefined,
    }),
  );
}

for (const [view, render] of [
  ["passe", (vm, order, state) => passMarkup(order, state)],
  ["foco", focusMarkup],
]) {
  test(`KDS montado (${view}): a 99Food com o artigo dela, o iFood com as frases de hoje`, async () => {
    for (const origin of ["IFOOD", "NINETYNINE_FOOD"]) {
      const vm = readyVm(origin === "IFOOD" ? "301" : "302", origin);
      const order = passOrderOf(vm);
      assert.ok(order.channelReady, `${origin}: a regra real nao pede o aviso; o teste nao prova nada`);
      for (const [state, props] of Object.entries(STATES)) {
        const labels = notifyLabels(await render(vm, order, props(order.orderId)));
        assert.equal(labels.length, 1, `${view} ${origin} ${state}: botao de aviso ausente`);
        const [label] = labels;
        assert.equal(label, KDS_TODAY[origin][state], `${view} ${origin} ${state}`);
        if (origin === "NINETYNINE_FOOD") {
          assertNinetyNineFoodPhrase("pt-BR", `${view} ${state}`, label);
        }
      }
    }
  });
}

test("KDS: os textos da 99Food existem nos dois idiomas, sem iFood, e o iFood segue com os de hoje", () => {
  const today = {
    "pt-BR": ["Avisar o iFood", "Avisando…", "iFood avisado"],
    "en-US": ["Notify iFood", "Notifying…", "iFood notified"],
  };
  for (const locale of LOCALES) {
    const t = catalogT(locale);
    assert.deepEqual(
      [
        t("kds.pass.channelReady"),
        t("kds.pass.channelReadySending"),
        t("kds.pass.channelReadyDone"),
      ],
      today[locale],
      locale,
    );
    for (const key of ["channelReady", "channelReadyDone"]) {
      const text = t(`kds.pass.ninetyNineFood.${key}`);
      assert.notEqual(text, `kds.pass.ninetyNineFood.${key}`, `${locale} sem ${key}`);
      assertNinetyNineFoodPhrase(locale, `${locale} kds ${key}`, text);
      assert.ok(text.includes("99Food"), `${locale} ${key}: nao diz 99Food`);
    }
    // "Avisando…" nao diz o parceiro: serve aos dois.
    assertNinetyNineFoodPhrase(locale, `${locale} kds sending`, t("kds.pass.channelReadySending"));
  }
  // O passe e o foco escolhem a chave pela fonte; o tradutor que so trocava o
  // nome nao diz mais o aviso.
  for (const file of ["../kds/KdsPassView.tsx", "../kds/KdsFocusView.tsx"]) {
    const source = read(file);
    assert.ok(
      source.includes('source === "ninetyNineFood"') &&
        source.includes("`kds.pass.ninetyNineFood.${key}`"),
      `${file}: a chave do aviso nao sai da fonte do pedido`,
    );
    assert.ok(
      !/kdsPartnerTranslator\([^)]*\)\("kds\.pass\.channelReady/.test(source),
      `${file}: o aviso ainda passa pelo tradutor que so troca o nome`,
    );
  }
});

test("os textos novos cabem em 80 caracteres (2 linhas a 360 px)", () => {
  for (const locale of LOCALES) {
    const texts = [
      ...NINETYNINE_FOOD_NOTICE_KEYS.map((key) =>
        catalogValue(catalogs[locale], partnerNoticeKey(key, "NINETYNINE_FOOD")),
      ),
      catalogValue(catalogs[locale], "kds.pass.ninetyNineFood.channelReady"),
      catalogValue(catalogs[locale], "kds.pass.ninetyNineFood.channelReadyDone"),
    ];
    assert.equal(texts.length, NINETYNINE_FOOD_NOTICE_KEYS.length + 2);
    for (const text of texts) {
      assert.equal(typeof text, "string");
      assert.ok([...text].length <= 80, `${locale}: ${[...text].length} caracteres em "${text}"`);
    }
  }
});

/*
 * A FAIXA DO PASSE COM O ARTIGO DA 99FOOD (16/11/2026, sub-onda E-2).
 *
 * "Pronto · o iFood conclui" e "Pronto · o entregador do iFood coleta" saiam,
 * num pedido da 99Food, como "o 99Food conclui" e "do 99Food coleta" no passe,
 * no foco e no cartao: o tradutor de parceiro so trocava o nome. Agora
 * `passReleaseLabelKey(release, surface, source)` devolve a chave da 99Food
 * (`kds.card.ninetyNineFood.*`, na parte do KDS) e os tres chamadores passam a
 * fonte do pedido.
 *
 * Provas:
 * 5. a chave: so a fonte da 99Food muda, e so nas duas faixas que citam o
 *    parceiro; o iFood e as demais fontes leem a chave de hoje;
 * 6. o texto como a tela o monta (tradutor de parceiro por cima da chave),
 *    nos dois idiomas: a 99Food sem "iFood", sem "o 99Food" e sem
 *    "do 99Food"; o iFood com as frases de hoje, palavra por palavra;
 * 7. o passe, o foco e o cartao MONTADOS, na retirada (o parceiro conclui) e
 *    na entrega do parceiro (o entregador dele coleta), com a regra real.
 */
const STRIP_RELEASES = ["awaitPartner", "awaitCourier"];
const PASS_SURFACES = ["card", "pass"];

/** As faixas de hoje, copiadas da parte do KDS antes desta mudanca. */
const KDS_STRIP_TODAY = {
  "pt-BR": {
    awaitPartner: "Pronto · o iFood conclui",
    awaitCourier: "Pronto · o entregador do iFood coleta",
  },
  "en-US": {
    awaitPartner: "Ready · iFood completes the order",
    awaitCourier: "Ready · iFood courier picks up",
  },
};

/** As faixas da 99Food, com o artigo dela. */
const KDS_STRIP_NINETYNINE_FOOD = {
  "pt-BR": {
    awaitPartner: "Pronto · a 99Food conclui",
    awaitCourier: "Pronto · o entregador da 99Food coleta",
  },
  "en-US": {
    awaitPartner: "Ready · 99Food completes the order",
    awaitCourier: "Ready · 99Food courier picks up",
  },
};

/** A faixa da 99Food: diz o nome dela, nunca o iFood nem o artigo dele. */
function assertNinetyNineFoodStrip(where, text) {
  assert.ok(typeof text === "string" && text.length > 0, `${where}: sem texto`);
  assert.ok(!text.includes("iFood"), `${where}: cita o iFood ("${text}")`);
  assert.ok(!text.includes("o 99Food"), `${where}: "o 99Food" ("${text}")`);
  assert.ok(!text.includes("do 99Food"), `${where}: "do 99Food" ("${text}")`);
  assert.ok(text.includes("99Food"), `${where}: nao diz 99Food ("${text}")`);
}

test("KDS faixa: so a 99Food muda a chave, e so nas duas faixas que citam o parceiro", async () => {
  const { passReleaseLabelKey } = await import("../kds/kds-pass-release.ts");
  const releases = [
    "floor",
    "customerPickup",
    "customerHandoff",
    "awaitDispatch",
    "awaitCourier",
    "awaitPartner",
  ];
  for (const surface of PASS_SURFACES) {
    for (const release of releases) {
      const where = `${surface} ${release}`;
      const today = passReleaseLabelKey(release, surface);
      for (const source of [
        "ifood",
        "internal",
        "publicLink",
        null,
        undefined,
      ]) {
        assert.equal(
          passReleaseLabelKey(release, surface, source),
          today,
          `${where} ${String(source)}: a chave de hoje mudou`,
        );
      }
      const ninety = passReleaseLabelKey(release, surface, "ninetyNineFood");
      if (STRIP_RELEASES.includes(release)) {
        assert.equal(today, `kds.card.${release}`, where);
        assert.equal(ninety, `kds.card.ninetyNineFood.${release}`, where);
      } else {
        assert.equal(
          ninety,
          today,
          `${where}: a 99Food mudou uma faixa sem parceiro`,
        );
      }
    }
  }
});

test("KDS faixa: a 99Food com o artigo dela nos dois idiomas, e o iFood com as frases de hoje", async () => {
  const { passReleaseLabelKey } = await import("../kds/kds-pass-release.ts");
  const { kdsPartnerTranslator } = await import("./channel-origin.js");
  for (const locale of LOCALES) {
    const t = catalogT(locale);
    for (const surface of PASS_SURFACES) {
      for (const release of STRIP_RELEASES) {
        const where = `${locale} ${surface} ${release}`;
        // O texto exatamente como o passe, o foco e o cartao o montam.
        const ifood = kdsPartnerTranslator(
          t,
          "ifood",
        )(passReleaseLabelKey(release, surface, "ifood"));
        assert.equal(ifood, KDS_STRIP_TODAY[locale][release], `${where} iFood`);
        const ninety = kdsPartnerTranslator(
          t,
          "ninetyNineFood",
        )(passReleaseLabelKey(release, surface, "ninetyNineFood"));
        assert.notEqual(
          ninety,
          `kds.card.ninetyNineFood.${release}`,
          `${where}: chave crua na tela`,
        );
        assertNinetyNineFoodStrip(`${where} 99Food`, ninety);
        assert.equal(
          ninety,
          KDS_STRIP_NINETYNINE_FOOD[locale][release],
          `${where} 99Food`,
        );
        assert.ok(
          [...ninety].length <= 80,
          `${where}: ${[...ninety].length} caracteres`,
        );
      }
    }
    // A chave da 99Food mora so na parte do KDS: o nucleo pesa no fecho de
    // entrada e nunca recebe o texto novo.
    assert.equal(
      catalogValue(cores[locale], "kds.card.ninetyNineFood"),
      undefined,
      `${locale}: a faixa da 99Food entrou no catalogo nucleo`,
    );
  }
});

/** Comanda PRONTA crua, como a API manda. Prato generico, sem cardapio real. */
function stripTicket(id, origin, channel, deliveredBy) {
  const startedAt = new Date(NOW - 12 * MINUTE).toISOString();
  return {
    id,
    orderId: `order-${id}`,
    kitchenStationId: "grill",
    kitchenStation: { id: "grill", name: "Grelha" },
    status: "READY",
    priority: 0,
    createdAt: startedAt,
    startedAt,
    updatedAt: startedAt,
    readyAt: new Date(NOW - 2 * MINUTE).toISOString(),
    order: {
      id: `order-${id}`,
      code: id,
      origin,
      channel,
      status: "READY",
      channelLink: deliveredBy ? { deliveredBy } : null,
    },
    items: [
      {
        id: `ti-${id}`,
        orderItemId: `oi-${id}`,
        orderItem: {
          id: `oi-${id}`,
          status: "READY",
          quantity: 1,
          cancelledAt: null,
          product: { name: `Prato ${id}`, preparationTimeMinutes: 10 },
          modifiers: [],
          notes: null,
        },
      },
    ],
  };
}

/** O texto de cada faixa `<tag class="...">` no markup (sem o icone). */
function awaitingStrips(markup, tag, className) {
  return [
    ...markup.matchAll(
      new RegExp(
        `<${tag} class="${className}" role="status">([\\s\\S]*?)</${tag}>`,
        "g",
      ),
    ),
  ].map((match) => match[1].replace(/<[^>]+>/g, "").trim());
}

/**
 * O que se le na tela, no por no de texto (atributos fora). No por no, e nao
 * tudo colado: "Balcão" seguido do selo "99Food" daria um "o 99Food" que
 * nenhuma frase diz.
 */
function textNodes(markup) {
  return markup
    .split(/<[^>]+>/)
    .map((text) => text.trim())
    .filter(Boolean);
}

test("KDS montado: a faixa do passe, do foco e do cartao com o artigo da 99Food, e a do iFood igual a de hoje", async () => {
  const { buildTicketVM } = await import("../kds/kds-model.ts");
  const { ticketPassRelease } = await import("../kds/kds-pass-release.ts");
  const { KdsTicketCard } = await import("../kds/KdsTicketCard.tsx");
  const { NINETYNINE_FOOD_DELIVERED_BY } = await import("./channel-origin.js");
  const cardMarkup = (vm) =>
    staticMarkup(
      createElement(KdsTicketCard, {
        vm,
        kind: "kitchen",
        mode: "integrated",
        busy: false,
        recent: false,
        selected: false,
        demo: false,
        pending: null,
        permissions: { canStart: true, canReady: true, canDeliver: true },
        onAction: () => undefined,
        onUndo: () => undefined,
        onItemReady: () => undefined,
        onSelect: () => undefined,
        onOpenDetails: () => undefined,
      }),
    );
  const views = [
    [
      "passe",
      "span",
      "kds-pass-awaiting",
      (vm, order) => passMarkup(order, STATES.idle()),
    ],
    [
      "foco",
      "span",
      "kds-pass-awaiting",
      (vm, order) => focusMarkup(vm, order, STATES.idle()),
    ],
    ["cartao", "p", "kds-ticket-awaiting", (vm) => cardMarkup(vm)],
  ];
  const cases = [
    { release: "awaitPartner", channel: "TAKEAWAY" },
    { release: "awaitCourier", channel: "DELIVERY" },
  ];
  let seq = 400;
  for (const { release, channel } of cases) {
    for (const origin of ["IFOOD", "NINETYNINE_FOOD"]) {
      const deliveredBy =
        channel !== "DELIVERY"
          ? null
          : origin === "IFOOD"
            ? "IFOOD"
            : NINETYNINE_FOOD_DELIVERED_BY;
      seq += 1;
      const vm = buildTicketVM(
        stripTicket(String(seq), origin, channel, deliveredBy),
        new Map(),
        20,
      );
      assert.equal(
        ticketPassRelease(vm.ticket),
        release,
        `${origin} ${channel}: a regra real nao da ${release}; o teste nao prova nada`,
      );
      assert.equal(vm.source, origin === "IFOOD" ? "ifood" : "ninetyNineFood");
      const order = passOrderOf(vm);
      for (const [view, tag, className, render] of views) {
        const where = `${view} ${origin} ${release}`;
        const markup = await render(vm, order);
        const strips = awaitingStrips(markup, tag, className);
        assert.equal(strips.length, 1, `${where}: faixa ausente`);
        if (origin === "IFOOD") {
          assert.equal(strips[0], KDS_STRIP_TODAY["pt-BR"][release], where);
        } else {
          assert.equal(
            strips[0],
            KDS_STRIP_NINETYNINE_FOOD["pt-BR"][release],
            where,
          );
          assertNinetyNineFoodStrip(where, strips[0]);
          // Nenhuma frase na tela do pedido da 99Food diz o iFood ou o artigo dele.
          for (const text of textNodes(markup)) {
            assert.ok(
              !text.includes("iFood"),
              `${where}: cita o iFood ("${text}")`,
            );
            assert.ok(
              !text.includes("o 99Food"),
              `${where}: "o 99Food" ("${text}")`,
            );
            assert.ok(
              !text.includes("do 99Food"),
              `${where}: "do 99Food" ("${text}")`,
            );
          }
        }
      }
    }
  }
});

/*
 * O RESTO DOS TEXTOS DE CANAL COM O ARTIGO DA 99FOOD (16/11/2026, P3 da
 * onda E3).
 *
 * O P1 mediu que o detalhe de Pedidos ainda dizia, pelo tradutor de parceiro
 * (que so troca o nome), cerca de 79 frases do iFood com o artigo dele
 * ("Taxas do iFood", "O iFood negou o cancelamento", eventos, disputa): num
 * pedido da 99Food saiam "do 99Food", "O 99Food negou". Agora cada uma tem a
 * chave da 99Food na parte `ordersQueue`, registrada em
 * `NINETYNINE_FOOD_NOTICE_KEYS` (chaves do nucleo) ou em
 * `NINETYNINE_FOOD_QUEUE_KEYS` (as que moram so na parte da rota). Os selos
 * de cancelamento e de conclusao e o
 * rotulo da situacao na linha da fila, que diziam "iFood" pelo `t` proprio
 * ("Concluido pelo iFood" num pedido da 99Food), passam a origem e trocam a
 * chave do mesmo jeito.
 *
 * Provas:
 * 8. toda chave da lista: a frase da 99Food sem "iFood" e sem o artigo dele;
 *    a do iFood igual a de hoje, byte a byte (tabela abaixo, copiada do
 *    catalogo antes desta mudanca);
 * 9. a frase da 99Food leva os mesmos valores interpolados da do iFood e
 *    nenhum []{}<> fora deles (a regra do operator-error);
 * 10. a chave plural troca pela raiz (`t(chave, { count })`);
 * 11. os selos MONTADOS, nas duas origens, e quem os desenha passa a origem;
 * 12. as excecoes do detalhe so aparecem atras do portao do iFood;
 * 13. a VARREDURA: todo arquivo de `apps/web/src` que usa um tradutor de
 *     parceiro esta classificado aqui, e toda chave que chega a ele com o
 *     artigo do iFood no pt-BR esta na lista ou nas excecoes, com o porque.
 */
const IFOOD_TODAY_DETAIL = {
  "pt-BR": {
    "orders.review.reasonsLoading": "Buscando os motivos aceitos pelo iFood...",
    "orders.review.reasonsError":
      "Não foi possível carregar os motivos do iFood. Recusar exige um motivo da lista — tente de novo.",
    "orders.review.reasonsEmpty":
      "O iFood não devolveu motivos para este pedido agora. Tente de novo em instantes.",
    "orders.review.reasonPick": "Motivo da recusa (lista do iFood)",
    "orders.review.quotaWarning":
      "última tentativa deste motivo nas próximas 12 h — depois dela o iFood ignora",
    "orders.review.quotaExhausted":
      "esgotado: o iFood ignora novas tentativas com este motivo até {{at}}",
    "orders.review.quotaExhaustedNoDate":
      "esgotado: o iFood ignora novas tentativas com este motivo por ora",
    "orders.review.quotaAlert":
      "Atenção: {{count}} motivo(s) de cancelamento chegaram ao limite do iFood nas últimas 12 h. Cancelar com um motivo esgotado não chega ao iFood — o pedido continuaria vivo lá.",
    "orders.review.cancelOnPartner": "Cancelar no iFood",
    "orders.review.cancelOnPartnerTitle": "Cancelar este pedido no iFood",
    "orders.review.cancelOnPartnerSubtitle":
      "O pedido já foi aceito: o cancelamento é pedido ao iFood com um motivo da lista dele. A cozinha e a entrega param aqui na hora.",
    "orders.nextAction.notifyPartner": "Avisar o iFood",
    "orders.nextAction.cancelledByPartner": "Cancelado no iFood",
    "orders.queueRow.cancelRefused": "iFood negou",
    "orders.queueRow.cancelNotDelivered": "iFood não avisado",
    "orders.queueRow.cancelPending": "Aguardando o iFood",
    "orders.detailAction.path.cancelledByPartner": "Cancelado no iFood",
    "orders.channelCard.modeIfood": "Entregador do iFood",
    "orders.channelCard.events_one": "{{count}} evento do iFood",
    "orders.channelCard.events_other": "{{count}} eventos do iFood",
    "orders.channelLogistics.courierFallback": "Entregador do iFood",
    "orders.channelLogistics.events.assignDriver":
      "Entregador alocado pelo iFood",
    "orders.channelLogistics.events.cancellationRequestFailed":
      "iFood negou o cancelamento",
    "orders.channelLogistics.events.cancellationRequested":
      "Cancelamento solicitado ao iFood",
    "orders.channelLogistics.events.deliveryCancellationRequested":
      "Entrega do iFood pediu o cancelamento",
    "orders.channelLogistics.events.cancelled": "Pedido cancelado no iFood",
    "orders.channelLogistics.sourcePartner": "Confirmado pelo iFood.",
    "orders.channelLogistics.dropValid":
      "Entrega confirmada — o iFood conclui o pedido automaticamente.",
    "orders.channelLogistics.dropUnavailable":
      "O iFood não respondeu à confirmação agora. A entrega NÃO foi confirmada — tente de novo.",
    "orders.channelSchedule.dontStartBefore":
      "Não inicie o preparo antes da hora — o cliente escolheu este horário e o prazo do iFood conta a partir dele.",
    "orders.channelDispute.title": "Negociação do iFood",
    "orders.channelDispute.scenario.preparationTime":
      "O iFood pediu revisão do tempo de preparo.",
    "orders.channelDispute.scenario.unknown":
      "O iFood abriu uma negociação para este pedido.",
    "orders.channelDispute.expired":
      "Prazo esgotado — a partir daqui o iFood decide sozinho.",
    "orders.channelDispute.acceptReasonLabel":
      "Motivo do aceite (escolha um dos que o iFood ofereceu)",
    "orders.channelDispute.timeoutAccept":
      "Se ninguém responder até o prazo, o iFood ACEITA o cancelamento — com reembolso ao cliente.",
    "orders.channelDispute.timeoutReject":
      "Se ninguém responder até o prazo, o iFood REJEITA o cancelamento.",
    "orders.channelDispute.timeoutUnknown":
      "Se ninguém responder até o prazo, o iFood decide sozinho ({{action}}).",
    "orders.channelDispute.rejectReasonLabel":
      "Motivo da rejeição (enviado ao iFood)",
    "orders.channelDispute.responded": "Resposta enviada ao iFood.",
    "orders.channelDispute.respondError":
      "O iFood não registrou a resposta agora. Tente de novo antes do prazo.",
    "orders.channelDispute.refundMax":
      "O iFood aceita reembolso de até {{amount}}.",
    "orders.channelDispute.refundAllowed": "Valores aceitos pelo iFood:",
    "orders.channelDispute.minutesAllowed": "Tempos aceitos pelo iFood:",
    "orders.channelDispute.unsupportedAlternatives":
      "O iFood também ofereceu: {{types}} — responda essa opção no Gestor de Pedidos.",
    "orders.consumerCancel.sending": "Enviando ao iFood...",
    "orders.consumerCancel.decisionSent":
      "Decisão enviada ao iFood: {{decision}}. O desfecho chega como evento.",
    "orders.consumerCancel.decisionRefused":
      "O iFood não registrou a decisão ({{decision}}) — ele já havia decidido ou recusou.",
    "orders.consumerCancel.accepted":
      "Cancelamento aceito: o iFood cancelou o pedido.",
    "orders.consumerCancel.expired":
      "Prazo esgotado — o iFood decidiu sozinho.",
    "orders.channelConclusion.chip.concluded": "Concluído pelo iFood",
    "orders.channelCancel.chip.requested": "Cancelamento solicitado ao iFood",
    "orders.channelCancel.chip.cancelledByPartner": "Cancelado pelo iFood",
    "orders.channelCancel.chip.refused": "iFood recusou o cancelamento",
    "orders.channelCancel.chip.unconfirmed":
      "iFood não confirmou o cancelamento",
    "orders.channelCancel.chip.notDelivered": "iFood não foi avisado",
    "orders.channelCancel.refusedTitle": "O iFood negou o cancelamento",
    "orders.channelCancel.refusedBody":
      "A recusa vale aqui, mas o pedido continua ativo no iFood — trate-o lá para a loja não ser penalizada.",
    "orders.channelCancel.requestedBody":
      "O pedido já parou aqui; o iFood ainda não respondeu. Ele só vira cancelado de verdade quando o iFood confirmar.",
    "orders.channelCancel.cancelledByPartnerBody":
      "O iFood confirmou o cancelamento. Conta e estoque foram acertados automaticamente quando possível.",
    "orders.channelCancel.notDeliveredBody":
      "Esta conexão não envia cancelamento ao iFood. O pedido foi cancelado só aqui — trate-o no Gestor de Pedidos.",
    "orders.channelCancel.partnerReason": "Resposta do iFood: {{reason}}",
    "orders.channelCancel.reopenHint":
      "O pedido continua ativo no iFood. Reabra aqui para a cozinha voltar a produzi-lo, ou cancele-o no Gestor de Pedidos.",
    "orders.channelPayment.partnerFees": "Taxas do iFood",
    "orders.channelPayment.divergence":
      "Diferença de {{amount}} entre o total do iFood e a soma dos itens",
  },
  "en-US": {
    "orders.review.reasonsLoading": "Fetching the reasons iFood accepts...",
    "orders.review.reasonsError":
      "Could not load the iFood reasons. Rejecting requires a reason from the list — try again.",
    "orders.review.reasonsEmpty":
      "iFood returned no reasons for this order right now. Try again shortly.",
    "orders.review.reasonPick": "Rejection reason (iFood list)",
    "orders.review.quotaWarning":
      "last attempt with this reason for the next 12 h — after it iFood ignores them",
    "orders.review.quotaExhausted":
      "used up: iFood ignores new attempts with this reason until {{at}}",
    "orders.review.quotaExhaustedNoDate":
      "used up: iFood ignores new attempts with this reason for now",
    "orders.review.quotaAlert":
      "Heads up: {{count}} cancellation reason(s) hit the iFood limit in the last 12 h. Cancelling with a used-up reason never reaches iFood — the order would stay alive there.",
    "orders.review.cancelOnPartner": "Cancel on iFood",
    "orders.review.cancelOnPartnerTitle": "Cancel this order on iFood",
    "orders.review.cancelOnPartnerSubtitle":
      "The order was already accepted: the cancellation is requested from iFood with a reason from its list. Kitchen and delivery stop here right away.",
    "orders.nextAction.notifyPartner": "Notify iFood",
    "orders.nextAction.cancelledByPartner": "Cancelled on iFood",
    "orders.queueRow.cancelRefused": "iFood refused",
    "orders.queueRow.cancelNotDelivered": "iFood not notified",
    "orders.queueRow.cancelPending": "Waiting for iFood",
    "orders.detailAction.path.cancelledByPartner": "Cancelled on iFood",
    "orders.channelCard.modeIfood": "iFood courier",
    "orders.channelCard.events_one": "{{count}} iFood event",
    "orders.channelCard.events_other": "{{count}} iFood events",
    "orders.channelLogistics.courierFallback": "iFood courier",
    "orders.channelLogistics.events.assignDriver": "Courier assigned by iFood",
    "orders.channelLogistics.events.cancellationRequestFailed":
      "iFood denied the cancellation",
    "orders.channelLogistics.events.cancellationRequested":
      "Cancellation requested to iFood",
    "orders.channelLogistics.events.deliveryCancellationRequested":
      "iFood delivery requested the cancellation",
    "orders.channelLogistics.events.cancelled": "Order cancelled on iFood",
    "orders.channelLogistics.sourcePartner": "Confirmed by iFood.",
    "orders.channelLogistics.dropValid":
      "Delivery confirmed — iFood completes the order on its own.",
    "orders.channelLogistics.dropUnavailable":
      "iFood did not answer the confirmation right now. The delivery was NOT confirmed — try again.",
    "orders.channelSchedule.dontStartBefore":
      "Do not start preparing early — the customer picked this time and the iFood deadline counts from it.",
    "orders.channelDispute.title": "iFood negotiation",
    "orders.channelDispute.scenario.preparationTime":
      "iFood asked to review the preparation time.",
    "orders.channelDispute.scenario.unknown":
      "iFood opened a negotiation for this order.",
    "orders.channelDispute.expired":
      "Deadline over — from here iFood decides on its own.",
    "orders.channelDispute.acceptReasonLabel":
      "Reason for accepting (pick one iFood offered)",
    "orders.channelDispute.timeoutAccept":
      "If nobody replies before the deadline, iFood ACCEPTS the cancellation — the customer is refunded.",
    "orders.channelDispute.timeoutReject":
      "If nobody replies before the deadline, iFood REJECTS the cancellation.",
    "orders.channelDispute.timeoutUnknown":
      "If nobody replies before the deadline, iFood decides on its own ({{action}}).",
    "orders.channelDispute.rejectReasonLabel":
      "Rejection reason (sent to iFood)",
    "orders.channelDispute.responded": "Reply sent to iFood.",
    "orders.channelDispute.respondError":
      "iFood did not register the reply right now. Try again before the deadline.",
    "orders.channelDispute.refundMax":
      "iFood accepts a refund of up to {{amount}}.",
    "orders.channelDispute.refundAllowed": "Amounts iFood accepts:",
    "orders.channelDispute.minutesAllowed": "Times iFood accepts:",
    "orders.channelDispute.unsupportedAlternatives":
      "iFood also offered: {{types}} — answer that option in the Order Manager.",
    "orders.consumerCancel.sending": "Sending to iFood...",
    "orders.consumerCancel.decisionSent":
      "Decision sent to iFood: {{decision}}. The outcome arrives as an event.",
    "orders.consumerCancel.decisionRefused":
      "iFood did not register the decision ({{decision}}) — it had already decided or refused.",
    "orders.consumerCancel.accepted":
      "Cancellation accepted: iFood cancelled the order.",
    "orders.consumerCancel.expired":
      "Deadline over — iFood decided on its own.",
    "orders.channelConclusion.chip.concluded": "Concluded by iFood",
    "orders.channelCancel.chip.requested": "Cancellation requested to iFood",
    "orders.channelCancel.chip.cancelledByPartner": "Cancelled by iFood",
    "orders.channelCancel.chip.refused": "iFood refused the cancellation",
    "orders.channelCancel.chip.unconfirmed":
      "iFood did not confirm the cancellation",
    "orders.channelCancel.chip.notDelivered": "iFood was not notified",
    "orders.channelCancel.refusedTitle": "iFood denied the cancellation",
    "orders.channelCancel.refusedBody":
      "The local rejection stands, but the order is still active on iFood — handle it there so the store is not penalized.",
    "orders.channelCancel.requestedBody":
      "The order already stopped here; iFood has not answered yet. It only becomes truly cancelled once iFood confirms.",
    "orders.channelCancel.cancelledByPartnerBody":
      "iFood confirmed the cancellation. Bill and stock were settled automatically where possible.",
    "orders.channelCancel.notDeliveredBody":
      "This connection does not send cancellations to iFood. The order was cancelled only here — handle it in the Order Manager.",
    "orders.channelCancel.partnerReason": "iFood response: {{reason}}",
    "orders.channelCancel.reopenHint":
      "The order is still active on iFood. Reopen it here so the kitchen produces it again, or cancel it in the Order Manager.",
    "orders.channelPayment.partnerFees": "iFood fees",
    "orders.channelPayment.divergence":
      "{{amount}} difference between the iFood total and the item sum",
  },
};

/** A frase de hoje do iFood para cada chave da lista (o P1 e esta onda). */
const IFOOD_TODAY = Object.fromEntries(
  LOCALES.map((locale) => [
    locale,
    { ...ORDERS_TODAY[locale], ...IFOOD_TODAY_DETAIL[locale] },
  ]),
);

/*
 * As duas listas do tradutor do aviso: as chaves do NUCLEO (a frase da 99Food
 * debaixo de `orders.ninetyNineFood`) e as que moram SO na parte da rota (a
 * linha da fila e o caminho do pedido, debaixo de
 * `orders.ninetyNineFoodQueue`).
 */
const { NINETYNINE_FOOD_QUEUE_KEYS } = await import(
  "../components/orders/orders-queue-locale.ts"
);
const ALL_NOTICE_KEYS = [
  ...NINETYNINE_FOOD_NOTICE_KEYS,
  ...NINETYNINE_FOOD_QUEUE_KEYS,
];

/** O artigo do iFood colado na 99Food: " o", " do", " ao", " pelo", " no". */
const NINETYNINE_FOOD_WRONG_ARTICLE = /(?:^|\s)(?:o|do|ao|pelo|no)\s+99Food/i;

/** A forma plural do i18next no fim da chave ("_one", "_other"...). */
const PLURAL_FORM = /_(?:zero|one|two|few|many|other)$/;

/** Os valores interpolados de uma frase ("{{count}}"), em ordem. */
function interpolations(text) {
  return [...text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)]
    .map((match) => match[1])
    .sort();
}

/** A frase crua da 99Food na parte da rota. */
function ninetyNineFoodRaw(locale, key) {
  return catalogValue(
    catalogs[locale],
    partnerNoticeKey(key, "NINETYNINE_FOOD"),
  );
}

test("Pedidos (16/11): toda chave da lista, na 99Food sem iFood nem o artigo dele, e no iFood a frase de hoje", () => {
  assert.ok(
    ALL_NOTICE_KEYS.length >= 70,
    `a lista encolheu (${ALL_NOTICE_KEYS.length})`,
  );
  for (const locale of LOCALES) {
    const ninety = detailT(locale, "NINETYNINE_FOOD");
    const ifood = detailT(locale, "IFOOD");
    for (const key of ALL_NOTICE_KEYS) {
      const where = `${locale} ${key}`;
      // A frase CRUA: o tradutor de parceiro por cima esconderia um "iFood"
      // esquecido nela.
      const raw = ninetyNineFoodRaw(locale, key);
      assert.equal(typeof raw, "string", `${where}: sem a frase da 99Food`);
      assert.ok(!/ifood/i.test(raw), `${where}: cita o iFood ("${raw}")`);
      const text = ninety(key);
      assert.equal(text, raw, `${where}: a tela nao le a frase da 99Food`);
      assert.ok(text.includes("99Food"), `${where}: nao diz 99Food ("${text}")`);
      assert.ok(
        !NINETYNINE_FOOD_WRONG_ARTICLE.test(text),
        `${where}: artigo do iFood na 99Food ("${text}")`,
      );
      // O iFood: a mesma chave e a frase de hoje, byte a byte.
      assert.ok(
        Object.hasOwn(IFOOD_TODAY[locale], key),
        `${where}: a chave entrou na lista sem a frase de hoje do iFood aqui`,
      );
      assert.equal(partnerNoticeKey(key, "IFOOD"), key, where);
      assert.equal(
        ifood(key),
        IFOOD_TODAY[locale][key],
        `${where}: a frase do iFood mudou`,
      );
    }
  }
});

test("Pedidos (16/11): as frases que moram so na parte da rota ficam debaixo de orders.ninetyNineFoodQueue, sem sobra", () => {
  assert.ok(NINETYNINE_FOOD_QUEUE_KEYS.length > 0, "a lista da parte esta vazia");
  for (const key of NINETYNINE_FOOD_QUEUE_KEYS) {
    assert.ok(
      !NINETYNINE_FOOD_NOTICE_KEYS.includes(key),
      `${key} esta nas duas listas`,
    );
    assert.equal(
      partnerNoticeKey(key, "NINETYNINE_FOOD"),
      key.replace(/^orders\./, "orders.ninetyNineFoodQueue."),
    );
    for (const origin of ["IFOOD", null, undefined, "PUBLIC_LINK"]) {
      assert.equal(partnerNoticeKey(key, origin), key, `${String(origin)} ${key}`);
    }
  }
  for (const locale of LOCALES) {
    // A frase do iFood mora na parte da rota, nunca no nucleo; a da 99Food
    // tambem nao entra no nucleo.
    for (const key of NINETYNINE_FOOD_QUEUE_KEYS) {
      assert.equal(catalogValue(cores[locale], key), undefined, `${locale} ${key} no nucleo`);
      assert.equal(typeof catalogValue(catalogs[locale], key), "string", `${locale} ${key}`);
    }
    assert.equal(
      catalogValue(cores[locale], "orders.ninetyNineFoodQueue"),
      undefined,
      `${locale}: a 99Food da parte entrou no nucleo`,
    );
    // Nem chave sobrando no ramo (texto sem uso).
    const leaves = [];
    const walk = (node, prefix) => {
      for (const [name, value] of Object.entries(node)) {
        if (value !== null && typeof value === "object") walk(value, `${prefix}.${name}`);
        else leaves.push(`${prefix}.${name}`);
      }
    };
    walk(
      catalogValue(catalogs[locale], "orders.ninetyNineFoodQueue"),
      "orders.ninetyNineFoodQueue",
    );
    assert.deepEqual(
      leaves.sort(),
      NINETYNINE_FOOD_QUEUE_KEYS.map((key) =>
        partnerNoticeKey(key, "NINETYNINE_FOOD"),
      ).sort(),
      `${locale}: o ramo da parte e a lista divergem`,
    );
  }
});

test("Pedidos (16/11): a frase da 99Food leva os mesmos valores da do iFood e nenhum []{}<> fora deles", () => {
  for (const locale of LOCALES) {
    for (const key of ALL_NOTICE_KEYS) {
      const where = `${locale} ${key}`;
      const raw = ninetyNineFoodRaw(locale, key);
      assert.deepEqual(
        interpolations(raw),
        interpolations(IFOOD_TODAY[locale][key]),
        `${where}: os valores interpolados divergem`,
      );
      assert.ok(
        !/[[\]{}<>]/.test(raw.replace(/\{\{\s*\w+\s*\}\}/g, "")),
        `${where}: simbolo fora de {{}} ("${raw}")`,
      );
      assert.ok([...raw].length <= 80, `${where}: ${[...raw].length} caracteres`);
    }
  }
});

test("Pedidos (16/11): a chave plural troca pela raiz e o i18next escolhe a forma", async () => {
  const plural = "orders.channelCard.events";
  assert.ok(
    NINETYNINE_FOOD_NOTICE_KEYS.includes(`${plural}_one`) &&
      NINETYNINE_FOOD_NOTICE_KEYS.includes(`${plural}_other`),
    "a lista perdeu a forma plural: o teste nao prova nada",
  );
  // O detalhe pede a RAIZ (`t("orders.channelCard.events", { count })`).
  assert.match(
    read("../components/orders/OrderDetailPanel.tsx"),
    /t\("orders\.channelCard\.events", \{/,
  );
  assert.equal(
    partnerNoticeKey(plural, "NINETYNINE_FOOD"),
    "orders.ninetyNineFood.channelCard.events",
  );
  for (const origin of ["IFOOD", null, undefined]) {
    assert.equal(partnerNoticeKey(plural, origin), plural, String(origin));
  }
  // So troca a raiz de chave plural da lista, nunca um ramo qualquer.
  assert.equal(
    partnerNoticeKey("orders.channelCard", "NINETYNINE_FOOD"),
    "orders.channelCard",
  );
  // O i18next de verdade, com a parte da rota registrada.
  const { default: i18next } = await import("i18next");
  const ptBRQueue = (
    await import("../i18n/locales/parts/pt-BR.ordersQueue.ts")
  ).default;
  i18next.addResourceBundle("pt-BR", "translation", ptBRQueue, true, true);
  const plainT = i18next.getFixedT("pt-BR");
  const ninety = partnerNoticeTranslator(plainT, "NINETYNINE_FOOD");
  assert.equal(ninety(plural, { count: 1 }), "1 evento da 99Food");
  assert.equal(ninety(plural, { count: 3 }), "3 eventos da 99Food");
  const ifood = partnerNoticeTranslator(plainT, "IFOOD");
  assert.equal(ifood(plural, { count: 1 }), "1 evento do iFood");
  assert.equal(ifood(plural, { count: 3 }), "3 eventos do iFood");
});

test("Pedidos (16/11): os selos MONTADOS dizem a 99Food com o artigo dela, e o iFood a frase de hoje", async () => {
  const { default: i18next } = await import("i18next");
  const ptBRQueue = (
    await import("../i18n/locales/parts/pt-BR.ordersQueue.ts")
  ).default;
  i18next.addResourceBundle("pt-BR", "translation", ptBRQueue, true, true);
  const { ChannelCancellationChip } = await import(
    "../components/orders/ChannelCancellationChip.tsx"
  );
  const { ChannelConclusionChip } = await import(
    "../components/orders/ChannelConclusionChip.tsx"
  );
  /** O texto do selo no markup (uma tag so, sem filhos). */
  const chipText = async (element) =>
    (await staticMarkup(element)).replace(/<[^>]+>/g, "").trim();

  const cancelStates = {
    REQUESTED: "requested",
    CANCELLED_BY_PARTNER: "cancelledByPartner",
    REFUSED_BY_PARTNER: "refused",
    UNCONFIRMED_BY_PARTNER: "unconfirmed",
    NOT_DELIVERED_TO_PARTNER: "notDelivered",
  };
  for (const [state, leaf] of Object.entries(cancelStates)) {
    const key = `orders.channelCancel.chip.${leaf}`;
    // O iFood (e o selo sem origem) le a frase de hoje.
    for (const origin of ["IFOOD", null, undefined]) {
      assert.equal(
        await chipText(createElement(ChannelCancellationChip, { state, origin })),
        IFOOD_TODAY["pt-BR"][key],
        `${state} ${String(origin)}`,
      );
    }
    const ninety = await chipText(
      createElement(ChannelCancellationChip, {
        state,
        origin: "NINETYNINE_FOOD",
      }),
    );
    assert.equal(ninety, ninetyNineFoodRaw("pt-BR", key), state);
    assertNinetyNineFoodPhrase("pt-BR", `selo ${state}`, ninety);
    assert.ok(!NINETYNINE_FOOD_WRONG_ARTICLE.test(ninety), `selo ${state}: "${ninety}"`);
  }

  const concluded = "orders.channelConclusion.chip.concluded";
  assert.equal(
    await chipText(
      createElement(ChannelConclusionChip, {
        conclusion: "concluded",
        origin: "IFOOD",
      }),
    ),
    IFOOD_TODAY["pt-BR"][concluded],
  );
  const ninetyConcluded = await chipText(
    createElement(ChannelConclusionChip, {
      conclusion: "concluded",
      origin: "NINETYNINE_FOOD",
    }),
  );
  assert.equal(ninetyConcluded, "Concluído pela 99Food");
  // "Saiu para entrega" nao diz o parceiro: serve aos dois.
  const dispatched = await Promise.all(
    ["IFOOD", "NINETYNINE_FOOD"].map((origin) =>
      chipText(
        createElement(ChannelConclusionChip, {
          conclusion: "dispatched",
          origin,
        }),
      ),
    ),
  );
  assert.equal(dispatched[1], dispatched[0]);
  assert.ok(!/ifood/i.test(dispatched[1]), dispatched[1]);

  // Quem desenha passa a origem: o detalhe (selo do cancelamento) e a linha
  // da fila (selo da conclusao e o rotulo da situacao, pela tabela unica).
  const panel = read("../components/orders/OrderDetailPanel.tsx");
  const card = read("../components/orders/OrderCard.tsx");
  assert.match(
    panel,
    /<ChannelCancellationChip\s+state=\{cancelChipState\}\s+origin=\{order\.origin\}\s*\/>/,
  );
  assert.match(
    card,
    /<ChannelConclusionChip\s+conclusion=\{conclusion\}\s+origin=\{order\.origin\}\s*\/>/,
  );
  assert.match(
    card,
    /import \{ partnerNoticeTranslator \} from "\.\/orders-queue-locale";/,
  );
  assert.match(card, /const t = partnerNoticeTranslator\(plainT, order\.origin\);/);
});

/*
 * AS EXCECOES DO DETALHE: o que so aparece no pedido do iFood. Cada uma e
 * provada pelo portao no proprio fonte; se o portao sumir, a excecao cai.
 */
const IFOOD_TRACKING_KEYS = [
  "orders.channelLogistics.trackingNoPosition",
  "orders.channelLogistics.trackingNotAllocated",
  "orders.channelLogistics.trackingNotIfood",
  "orders.channelLogistics.trackingError",
];
const DETAIL_IFOOD_ONLY = {
  "orders.review.subtitleIfood":
    'so no pedido do iFood (`order.origin === "IFOOD"`); a 99Food le `subtitleNinetyNineFood`',
  "orders.channelPayment.benefitIfood":
    'so com `benefit.sponsor === "IFOOD"`; o cupom da 99Food chega como MERCHANT ou 99FOOD',
  ...Object.fromEntries(
    IFOOD_TRACKING_KEYS.map((key) => [
      key,
      'o rastreio do entregador so existe com `logistics.deliveredBy === "IFOOD"`',
    ]),
  ),
};
/**
 * A dica do localizador chega a 99Food, mas a frase dela espera o dono: o
 * contrato da homologacao ("the locator hint says the COURIER dials it on the
 * 0800 line", `channel-homologation-contract.test.mjs`) exige "0800" em TODA
 * dica do localizador do catalogo, e na 99Food o localizador e o ramal do
 * telefone intermediado (`ninetynine-food.adapter.ts`), sem prova de 0800.
 * Escrever "0800" sem prova seria mentir; segue a frase do iFood (pendencia).
 */
const DETAIL_EXCEPTIONS = {
  ...DETAIL_IFOOD_ONLY,
  "orders.channelLogistics.localizerHint":
    "o contrato do 0800 vale para toda dica do localizador; a da 99Food espera o dono (pendencia do P3)",
};

test("Pedidos (16/11): as excecoes do detalhe so aparecem atras do portao do iFood", () => {
  const panel = read("../components/orders/OrderDetailPanel.tsx");
  assert.match(
    panel,
    /order\.origin === "IFOOD"\s*\?\s*t\("orders\.review\.subtitleIfood"\)/,
  );
  assert.match(
    panel,
    /benefit\.sponsor === "IFOOD"\s*\?\s*t\("orders\.channelPayment\.benefitIfood"\)/,
  );
  // A excecao do localizador vale enquanto o contrato do 0800 valer.
  const homologation = read("./channel-homologation-contract.test.mjs");
  assert.ok(
    homologation.includes('matchAll(/localizerHint:\\s*"([^"]+)"/g)') &&
      homologation.includes("assert.match(hint, /0800/"),
    "o contrato do 0800 mudou: a dica do localizador da 99Food pode entrar na lista",
  );
  const gateAt = panel.indexOf('{logistics.deliveredBy === "IFOOD" && (');
  const gateEnd = panel.indexOf("{logistics.timeline.length > 0 && (", gateAt);
  assert.ok(gateAt > 0 && gateEnd > gateAt, "nao achei o bloco do rastreio");
  for (const key of IFOOD_TRACKING_KEYS) {
    const uses = [...panel.matchAll(new RegExp(`"${key.replaceAll(".", "\\.")}"`, "g"))];
    assert.ok(uses.length > 0, `${key} sumiu do detalhe: a excecao ficou velha`);
    for (const use of uses) {
      assert.ok(
        use.index > gateAt && use.index < gateEnd,
        `${key} fora do portao do iFood`,
      );
    }
  }
});

/*
 * A VARREDURA. Quem diz texto de canal por um tradutor de parceiro
 * (`partnerTranslator`/`kdsPartnerTranslator`, que so trocam o nome, ou
 * `partnerNoticeTranslator`, que troca a chave) esta classificado aqui com o
 * ALCANCE do `t` traduzido:
 * - `roots`: o componente que monta o `t`, mais as declaracoes do proprio
 *   arquivo que ele usa (menos as que tem `useTranslation` proprio);
 * - `companions`: modulos que recebem esse `t` ou devolvem chaves que ele
 *   traduz (`t(nextAction.labelKey)`, `t(pathStep.labelKey)`, o portao da
 *   saida para entrega);
 * - `passRelease`: o KDS so passa pelo tradutor a chave da faixa
 *   (`passReleaseLabelKey`), que a fonte do pedido ja troca (sub-onda E-2).
 * Arquivo novo usando um tradutor de parceiro reprova ate ser classificado.
 */
const INTEGRATIONS_PENDING =
  "rota de Integracoes: a parte `ordersQueue` nao viaja la e a parte `integrations` ficou fora deste corte (pendencia do P3, 16/11/2026)";
const INTEGRATIONS_MERCHANT_PENDING_KEYS = [
  "integrations.center.merchant.autoAccept.body",
  "integrations.center.merchant.available.unknown",
  "integrations.center.merchant.hours.closedWarning",
  "integrations.center.merchant.hours.saved",
  "integrations.center.merchant.hours.staleError",
  "integrations.center.merchant.hours.staleWarning",
  "integrations.center.merchant.loading",
  "integrations.center.merchant.pause.alreadyGone",
  "integrations.center.merchant.pause.notReopenable",
  "integrations.center.merchant.pause.paused",
  "integrations.center.merchant.pause.reopened",
  "integrations.center.merchant.pause.unconfirmed",
  "integrations.center.merchant.profile.addressEmpty",
  "integrations.center.merchant.profile.aria",
  "integrations.center.merchant.profile.averageTicket",
  "integrations.center.merchant.profile.createdAt",
  "integrations.center.merchant.profile.exclusive",
  "integrations.center.merchant.profile.failed",
  "integrations.center.merchant.profile.fetchedAt",
  "integrations.center.merchant.profile.loading",
  "integrations.center.merchant.profile.operationsEmpty",
  "integrations.center.merchant.profile.reason.forbidden",
  "integrations.center.merchant.profile.reason.notFound",
  "integrations.center.merchant.profile.title",
  "integrations.center.merchant.statusAria",
  "integrations.center.merchant.statusEmpty",
  "integrations.center.merchant.title",
  "integrations.center.merchant.unavailable",
  "integrations.center.merchant.unavailableWithReason",
  "integrations.center.merchant.validation.isConnected",
];
const PARTNER_TRANSLATOR_USERS = {
  "components/orders/OrderDetailPanel.tsx": {
    roots: ["OrderDetailPanel"],
    companions: [
      "components/orders/channel-dispatch-gate.ts",
      "components/orders/link-payment.ts",
      "components/orders/order-clock.ts",
      "components/orders/order-path.ts",
      "components/orders/orders-next-action.ts",
      "components/orders/orders.utils.ts",
    ],
    exceptions: DETAIL_EXCEPTIONS,
  },
  "components/orders/OrderCard.tsx": {
    roots: ["OrderCard"],
    companions: [
      "components/orders/order-clock.ts",
      "components/orders/orders-next-action.ts",
      "components/orders/orders.utils.ts",
    ],
  },
  "components/orders/ChannelCancellationChip.tsx": {
    roots: ["ChannelCancellationChip"],
    companions: [],
  },
  "components/orders/ChannelConclusionChip.tsx": {
    roots: ["ChannelConclusionChip"],
    companions: [],
  },
  "components/integrations/IntegrationManagementCenter.tsx": {
    roots: ["ChannelMerchantPanel"],
    companions: [],
    exceptions: Object.fromEntries(
      INTEGRATIONS_MERCHANT_PENDING_KEYS.map((key) => [key, INTEGRATIONS_PENDING]),
    ),
  },
  "kds/KdsPassView.tsx": { passRelease: true },
  "kds/KdsFocusView.tsx": { passRelease: true },
  "kds/KdsTicketCard.tsx": { passRelease: true },
};

/** O fonte sem comentarios: chave citada em comentario nao conta. */
function withoutComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/[^\n]*/gm, "$1");
}

const TOP_LEVEL_DECLARATION =
  /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|const|let|var|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/gm;

/** Cada declaracao de topo do arquivo, do nome ate a proxima. */
function topLevelBlocks(source) {
  const marks = [...source.matchAll(TOP_LEVEL_DECLARATION)].map((match) => ({
    name: match[1],
    at: match.index,
  }));
  const blocks = new Map();
  marks.forEach((mark, index) => {
    blocks.set(
      mark.name,
      source.slice(mark.at, marks[index + 1]?.at ?? source.length),
    );
  });
  return blocks;
}

/** O alcance do `t` traduzido: as raizes e o que elas usam do arquivo. */
function translatedScope(source, roots) {
  const blocks = topLevelBlocks(source);
  const seen = new Set(roots);
  const queue = [...roots];
  let scope = "";
  while (queue.length > 0) {
    const name = queue.shift();
    const block = blocks.get(name);
    assert.ok(block, `a declaracao ${name} sumiu: reclassifique o arquivo`);
    scope += block;
    for (const [, id] of block.matchAll(/\b([A-Za-z_$][\w$]*)\b/g)) {
      if (seen.has(id) || !blocks.has(id)) continue;
      seen.add(id);
      // Componente com `useTranslation` proprio nao recebe este `t`.
      if (/\buseTranslation\(/.test(blocks.get(id))) continue;
      queue.push(id);
    }
  }
  return scope;
}

/** As chaves literais do texto, mais as folhas de `prefixo.${...}`. */
function catalogKeysIn(text, catalog) {
  const keys = new Set(
    [...text.matchAll(/["'`]((?:orders|kds|integrations)\.[\w.]*\w)["'`]/g)].map(
      (match) => match[1],
    ),
  );
  for (const [, prefix] of text.matchAll(
    /`((?:orders|kds|integrations)\.[\w.]*\w)\.\$\{/g,
  )) {
    const branch = catalogValue(catalog, prefix);
    if (branch !== null && typeof branch === "object") {
      for (const leaf of Object.keys(branch)) keys.add(`${prefix}.${leaf}`);
    }
  }
  return keys;
}

/** A frase da chave, ou as formas plurais dela. */
function catalogTexts(catalog, key) {
  const value = catalogValue(catalog, key);
  if (typeof value === "string") return [value];
  return ["zero", "one", "two", "few", "many", "other"]
    .map((form) => catalogValue(catalog, `${key}_${form}`))
    .filter((text) => typeof text === "string");
}

/**
 * O iFood com artigo ou concordancia masculina, que a troca de nome deixaria
 * errada na 99Food: "o/do/ao/pelo/no iFood", o iFood sujeito no comeco da
 * frase ("iFood negou") e o participio dele ("iFood avisado"). "Cliente
 * iFood" e o nome sozinho passam.
 */
const IFOOD_MASCULINE = [
  /(?:^|[^\p{L}])(?:o|os|do|dos|ao|aos|pelo|pelos|no|nos|num|um)\s+iFood\b/iu,
  /(?:^|[.!?:;—–(]\s*)iFood\s+\p{L}/u,
  /\biFood\s+(?:não\s+)?(?:foi\s+)?\p{L}+(?:ado|ido)\b/u,
];
const saysIfoodMasculine = (text) =>
  IFOOD_MASCULINE.some((rule) => rule.test(text));

test("Pedidos (16/11): a varredura -- toda chave com o artigo do iFood que chega a um tradutor de parceiro tem a frase da 99Food, ou o porque", async () => {
  const { readdirSync } = await import("node:fs");
  const { passReleaseLabelKey } = await import("../kds/kds-pass-release.ts");
  const catalog = await loadCatalogWithParts("pt-BR", [
    "ordersQueue",
    "kds",
    "integrations",
  ]);

  // A regra pega o que deve pegar (e nao o nome sozinho).
  for (const text of [
    "Taxas do iFood",
    "O iFood negou o cancelamento",
    "iFood negou",
    "iFood não avisado",
    "Concluído pelo iFood",
  ]) {
    assert.ok(saysIfoodMasculine(text), `a regra deixou passar "${text}"`);
  }
  for (const text of ["iFood", "Cliente iFood", "Loja iFood: {{id}}"]) {
    assert.ok(!saysIfoodMasculine(text), `a regra pegou "${text}"`);
  }

  // Quem usa um tradutor de parceiro em apps/web/src.
  const srcDir = new URL("../", import.meta.url);
  const files = [];
  const walk = (dir, prefix) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const rel = `${prefix}${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name === "locales" || entry.name === "node_modules") continue;
        walk(new URL(`${entry.name}/`, dir), `${rel}/`);
      } else if (
        /\.(?:tsx?|jsx?|mjs)$/.test(entry.name) &&
        !/\.test\.|\.d\.ts$/.test(entry.name)
      ) {
        files.push(rel);
      }
    }
  };
  walk(srcDir, "");
  const users = files
    .filter((rel) => rel !== "lib/channel-origin.js")
    .filter((rel) =>
      /\b(?:kdsPartnerTranslator|partnerTranslator|partnerNoticeTranslator)\(/.test(
        withoutComments(read(`../${rel}`)),
      ),
    )
    .sort();
  assert.deepEqual(
    users,
    Object.keys(PARTNER_TRANSLATOR_USERS).sort(),
    "arquivo novo (ou que saiu) com tradutor de parceiro: classifique-o aqui",
  );

  // As duas faixas do KDS que a fonte da 99Food troca (sub-onda E-2).
  const kdsCovered = new Set();
  for (const surface of ["card", "pass"]) {
    for (const release of [
      "floor",
      "customerPickup",
      "customerHandoff",
      "awaitDispatch",
      "awaitCourier",
      "awaitPartner",
    ]) {
      const today = passReleaseLabelKey(release, surface);
      if (passReleaseLabelKey(release, surface, "ninetyNineFood") !== today) {
        kdsCovered.add(today);
      }
    }
  }
  const ordersCovered = new Set(
    ALL_NOTICE_KEYS.flatMap((key) => [key, key.replace(PLURAL_FORM, "")]),
  );

  const reached = new Set();
  const usedExceptions = new Set();
  const missing = [];
  let masculine = 0;
  for (const [file, conf] of Object.entries(PARTNER_TRANSLATOR_USERS)) {
    const source = withoutComments(read(`../${file}`));
    let keys;
    if (conf.passRelease) {
      const calls = source.match(/\bkdsPartnerTranslator\(/g) ?? [];
      const viaRelease =
        source.match(
          /\bkdsPartnerTranslator\([^()]*\)\(passReleaseLabelKey\(/g,
        ) ?? [];
      assert.ok(
        calls.length > 0 && viaRelease.length === calls.length,
        `${file}: o KDS passou outra chave pelo tradutor de parceiro`,
      );
      keys = catalogKeysIn(
        withoutComments(read("../kds/kds-pass-release.ts")),
        catalog,
      );
    } else {
      keys = catalogKeysIn(translatedScope(source, conf.roots), catalog);
      for (const companion of conf.companions) {
        const name = companion.split("/").pop().replace(/\.tsx?$/, "");
        assert.ok(
          source.includes(`from "./${name}"`),
          `${file} nao importa ${companion}`,
        );
        for (const key of catalogKeysIn(
          withoutComments(read(`../${companion}`)),
          catalog,
        )) {
          keys.add(key);
        }
      }
    }
    assert.ok(keys.size > 0, `${file}: a varredura nao achou chave nenhuma`);
    for (const key of keys) {
      reached.add(key);
      const texts = catalogTexts(catalog, key);
      if (!texts.some(saysIfoodMasculine)) continue;
      masculine += 1;
      if (
        ordersCovered.has(key) ||
        ordersCovered.has(key.replace(PLURAL_FORM, "")) ||
        kdsCovered.has(key)
      ) {
        continue;
      }
      if (conf.exceptions && Object.hasOwn(conf.exceptions, key)) {
        usedExceptions.add(`${file} ${key}`);
        continue;
      }
      missing.push(`${file}: ${key} ("${texts[0]}")`);
    }
  }
  assert.deepEqual(
    missing,
    [],
    "frase de canal com o artigo do iFood sem a frase da 99Food nem excecao",
  );
  assert.ok(
    masculine >= 70,
    `a varredura achou so ${masculine} frases do iFood: ela nao prova nada`,
  );
  // Excecao que a varredura nao encontra mais e excecao velha.
  for (const [file, conf] of Object.entries(PARTNER_TRANSLATOR_USERS)) {
    for (const key of Object.keys(conf.exceptions ?? {})) {
      assert.ok(
        usedExceptions.has(`${file} ${key}`),
        `excecao velha: ${file} ${key}`,
      );
    }
  }
  // Nenhuma frase da 99Food sem uso: toda chave da lista chega a uma tela.
  for (const key of ALL_NOTICE_KEYS) {
    assert.ok(
      reached.has(key) || reached.has(key.replace(PLURAL_FORM, "")),
      `${key}: a frase da 99Food nao chega a tela nenhuma`,
    );
  }
});
