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
