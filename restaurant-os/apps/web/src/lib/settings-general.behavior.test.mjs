import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  act,
  click,
  flush,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

/*
 * CONFIGURACOES › GERAL NO DESENHO DA LOJA PUBLICA (campanha config-abas,
 * aba 01, 06/10/2026). Desenho e tabela "campo antigo -> lugar novo" em
 * `auditoria/config-abas/01-geral/spec.md`.
 *
 * O que nao pode se perder, e por isso e cobrado aqui:
 *  - os TRES campos de antes (fuso, moeda, idioma) com as MESMAS opcoes e
 *    rotulos de `settings.config.ts`, cada um num painel;
 *  - a moeda continua confirmando ANTES de gravar, com as frases de antes
 *    (nada e convertido) — agora no proprio cartao, nunca num modal;
 *  - o servidor recebe o mesmo PATCH de antes, so com o que mudou;
 *  - quem so le nao grava; quem so tem entregas so ve entregas;
 *  - o cartao de entregas inteiro (ponto de saida e faixas) mora na aba.
 */
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const t = (key, params) => (params ? `${key}|${JSON.stringify(params)}` : key);
const i18n = { useTranslation: () => ({ t, i18n: { language: "pt-BR" } }) };
const translation = { __esModule: true, default: { t } };
const formatting = loadComponent("ui/formatters.ts", {
  "../i18n": translation,
});
formatting.configureFormatting({
  locale: "pt-BR",
  currency: "BRL",
  timeZone: "America/Sao_Paulo",
});
const config = loadComponent("components/settings/settings.config.ts");
const model = loadComponent("components/settings/general/general-model.ts");
const fields = model.generalFieldsOf(config.settingGroups);
const pt = loadComponent("i18n/locales/parts/pt-BR.settings.ts").default
  .settings;
const en = loadComponent("i18n/locales/parts/en-US.settings.ts").default
  .settings;
const read = (path) =>
  readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const lookup = (catalog, path) =>
  path.split(".").reduce((node, part) => node?.[part], catalog);

test("the three old fields keep their options, the sensitive mark and the warning in settings.config", () => {
  const general = config.settingGroups.find((group) => group.id === "general");
  assert.deepEqual(
    general.rows.map((row) => row.key),
    ["timezone", "currency", "locale"],
  );
  assert.deepEqual(
    fields.timezone.options.map((option) => option.value),
    ["America/Sao_Paulo", "America/Manaus", "America/Rio_Branco"],
  );
  assert.deepEqual(
    fields.currency.options.map((option) => option.value),
    ["BRL", "USD", "EUR"],
  );
  assert.deepEqual(
    fields.locale.options.map((option) => option.value),
    ["pt-BR", "en-US"],
  );
  // A moeda continua sensivel e confirmada (o freio de antes).
  assert.equal(fields.currency.confirm, "currency");
  assert.equal(fields.currency.warningKey, "settings.config.warnings.currency");
});

test("the tab texts exist in both catalogs: areas, panels, tabs, kit shell", () => {
  const registry = read("../components/settings/general/general-registry.ts");
  for (const catalog of [pt, en]) {
    for (const area of ["inicio", "entregas"])
      for (const leaf of ["label", "question"])
        assert.equal(
          typeof lookup(catalog, `general.areas.${area}.${leaf}`),
          "string",
          `general.areas.${area}.${leaf}`,
        );
    for (const panel of ["fuso", "moeda", "idioma", "saida", "faixas"]) {
      assert.match(
        registry,
        new RegExp(`id: "${panel}"`),
        `${panel} no registro`,
      );
      for (const leaf of ["title", "question", "where"])
        assert.equal(
          typeof lookup(catalog, `general.panels.${panel}.${leaf}`),
          "string",
          `general.panels.${panel}.${leaf}`,
        );
    }
    for (const tab of ["endereco", "mapa"])
      for (const branch of ["tabs", "tabsShort"])
        assert.equal(
          typeof lookup(catalog, `general.panels.saida.${branch}.${tab}`),
          "string",
          `saida.${branch}.${tab}`,
        );
    for (const key of [
      "crumb.root",
      "crumb.open",
      "crumb.sections",
      "crumb.draftElsewhere",
      "crumb.draftNote",
      "readOnly",
      "save.loading",
      "save.unread",
      "footer.readOnly",
      "footer.blocked",
      "nav.label",
      "nav.group",
      "nav.ok",
      "nav.issues_one",
      "nav.issues_other",
      "save.saved",
      "save.savedAt",
      "save.saving",
      "save.error",
      "save.draft",
      "save.readonly",
      "drawer.close",
      "drawer.where",
      "drawer.tabs",
      "footer.simple",
      "footer.listHint",
      "footer.done",
      "footer.discardAsk",
      "footer.keepEditing",
      "footer.discardConfirm",
      "field.saving",
      "field.saved",
      "field.savedTime",
      "field.notSaved",
      "field.retry",
      "preview.show",
      "preview.close",
      "preview.example",
      "preview.draft",
      "mobile.back",
      "mobile.areaOk",
      "mobile.areaIssues_one",
      "index.title",
      "index.search",
      "index.result_other",
    ])
      assert.equal(
        typeof lookup(catalog, `kit.${key}`),
        "string",
        `kit.${key}`,
      );
    for (const key of [
      "home.hourOk",
      "home.hourDevice",
      "home.currencyOk",
      "home.localeOk",
      "home.deliveryOk",
      "home.delivery_missing",
      "home.delivery_unknown",
      "home.delivery_loading",
      "idioma.confirm.question",
      "idioma.confirm.team",
      "idioma.confirm.format",
      "idioma.confirm.keep",
      "idioma.confirm.confirm",
      "fuso.confirm.question",
      "fuso.confirm.store",
      "fuso.confirm.devices",
      "fuso.confirm.back",
      "fuso.confirm.keep",
      "fuso.confirm.confirm",
      "moeda.keep",
      "moeda.noConversion",
      "entregas.readOnly",
      "entregas.saidaHint",
      "entregas.faixasHint",
      "entregas.dirtyHint",
      "preview.title",
      "preview.lastZone",
      "cards.saida_missing",
      "cards.faixasValue_one",
      "cards.saidaPin",
    ])
      assert.equal(
        typeof lookup(catalog, `general.${key}`),
        "string",
        `general.${key}`,
      );
  }
});

test("the fee preview follows the server rule and the clocks say the real offset", () => {
  const cfg = {
    maxKm: 12,
    zones: [
      { maxKm: 8, feeCents: 900 },
      { maxKm: 4, feeCents: 600 },
    ],
  };
  // A primeira faixa que cobre; alem da ultima e dentro do raio, a ultima; fora do raio, fora.
  assert.deepEqual(model.feeForDistance(3.2, cfg), {
    feeCents: 600,
    outOfRange: false,
  });
  assert.deepEqual(model.feeForDistance(4, cfg), {
    feeCents: 600,
    outOfRange: false,
  });
  assert.deepEqual(model.feeForDistance(10, cfg), {
    feeCents: 900,
    outOfRange: false,
  });
  assert.deepEqual(model.feeForDistance(13, cfg), {
    feeCents: 900,
    outOfRange: true,
  });
  assert.deepEqual(model.radiusBeyondLastZone(cfg), { from: 8, to: 12 });
  assert.equal(
    model.radiusBeyondLastZone({
      maxKm: 8,
      zones: [{ maxKm: 8, feeCents: 1 }],
    }),
    null,
  );
  const now = new Date("2026-10-06T15:41:00.000Z");
  assert.equal(model.utcOffset("America/Sao_Paulo", now), "UTC−3");
  assert.equal(model.utcOffset("America/Rio_Branco", now), "UTC−5");
  assert.equal(
    model.clockText(now, { timeZone: "America/Manaus", locale: "pt-BR" }),
    "11:41",
  );
  assert.equal(
    model.deviceClockDiffers(now, "America/Sao_Paulo", "America/Sao_Paulo"),
    false,
  );
  assert.equal(
    model.deviceClockDiffers(now, "America/Sao_Paulo", "America/Bahia"),
    false,
    "outro fuso com o mesmo relogio nao e aviso",
  );
  assert.equal(
    model.deviceClockDiffers(now, "America/Sao_Paulo", "America/Manaus"),
    true,
  );
  assert.equal(model.deviceClockDiffers(now, "America/Sao_Paulo", null), false);
  assert.equal(model.zoneCity("America/Rio_Branco"), "Rio Branco");
  assert.equal(
    model.moneyText(123456, { currency: "USD", locale: "en-US" }),
    "$1,234.56",
  );
  assert.equal(
    model.originState({
      isPending: false,
      isError: false,
      data: { lat: 1, lng: 2 },
    }),
    "ok",
  );
  assert.equal(
    model.originState({
      isPending: false,
      isError: false,
      data: { lat: null, lng: null },
    }),
    "missing",
  );
  assert.equal(
    model.originState({ isPending: false, isError: true }),
    "unknown",
  );
  assert.equal(
    model.originState({ isPending: true, isError: false }),
    "loading",
  );
  assert.ok(
    model.msToNextMinute(now) > 0 && model.msToNextMinute(now) <= 60_025,
  );
});

function harness({
  canView = true,
  canManage = true,
  canReachDelivery = true,
  canManageDelivery = true,
  location,
  deliveryConfigRead,
  sessionScope,
} = {}) {
  const calls = { settings: [], branchReads: 0, origin: [], zones: [] };
  const control = { failSave: null, failRead: null };
  const settings = {
    timezone: "America/Sao_Paulo",
    currency: "BRL",
    locale: "pt-BR",
    serviceFeePercent: 10,
  };
  const api = {
    branchSettings: async () => {
      calls.branchReads += 1;
      if (control.failRead) throw new Error(control.failRead);
      return { ...settings };
    },
    updateBranchSettings: async (_token, patch) => {
      calls.settings.push(patch);
      if (control.failSave) throw new Error(control.failSave);
      Object.assign(settings, patch);
      return { ...settings };
    },
    deliveryLocation: async () =>
      location ?? {
        name: "Filial",
        lat: -23.56,
        lng: -46.65,
        addressLabel: "Avenida Paulista, 1000",
        mapboxToken: null,
        deliveryConfig: { maxKm: 12, zones: [] },
      },
    deliveryConfig:
      deliveryConfigRead ??
      (async () => ({
        maxKm: 12,
        zones: [
          { maxKm: 4, feeCents: 600 },
          { maxKm: 8, feeCents: 900 },
        ],
      })),
    deliverySetLocation: async (...args) => {
      calls.origin.push(args);
      return { lat: 0, lng: 0, addressLabel: args[1] };
    },
    deliverySetConfig: async (_token, body) => {
      calls.zones.push(body);
      return body;
    },
    deliveryQuote: async () => ({ lat: -23.5, lng: -46.6 }),
  };
  const operatorError = {
    operatorErrorMessage: (error, _t, fallback) => error?.message ?? fallback,
  };
  const { default: GeneralSettingsTab } = loadComponent(
    "components/settings/general/GeneralSettingsTab.tsx",
    {
      "react-i18next": i18n,
      "../../../ui/formatters": formatting,
      "../../ui/formatters": formatting,
      "../../../lib/api": { api },
      "../../lib/api": { api },
      "../../../lib/operator-error": operatorError,
      "../../lib/operator-error": operatorError,
      "./AddressMiniMap": {
        AddressMiniMap: () =>
          React.createElement("div", { "data-map": "fixture" }),
      },
    },
  );
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const sessions = [];
  const props = {
    token: "session",
    fields,
    canView,
    canManage,
    canReachDelivery,
    canManageDelivery,
    onSessionChange: (update) => sessions.push(update),
    settingsNav: React.createElement(
      "button",
      { type: "button" },
      "Usuarios e cargos",
    ),
    draftElsewhere: false,
    sessionScope,
  };
  return { GeneralSettingsTab, client, calls, props, control, sessions };
}

/** Espera quadros de animacao (o foco da gaveta e da retomada moram neles). */
async function frames(count = 2) {
  for (let index = 0; index < count; index += 1)
    await act(async () => {
      await new Promise((done) => window.requestAnimationFrame(() => done()));
    });
  await flush();
}

async function open(
  harnessed,
  Root = harnessed.GeneralSettingsTab,
  props = harnessed.props,
) {
  const screen = await mount(Root, props, (child) =>
    React.createElement(
      QueryClientProvider,
      { client: harnessed.client },
      child,
    ),
  );
  const $ = (selector) => screen.element.querySelector(selector);
  const $$ = (selector) => [...screen.element.querySelectorAll(selector)];
  const button = (text) =>
    $$("button").find((node) => node.textContent === text);
  const drawer = () => $(".skit-drawer");
  const openCard = async (panel) => {
    await click($(`[data-card="${panel}"] .skit-card__open`));
    await waitFor(() => drawer().dataset.panel === panel, `painel ${panel}`);
  };
  const radio = (value) =>
    drawer().querySelector(`[role="radio"][data-value="${value}"]`);
  return { screen, $, $$, button, drawer, openCard, radio };
}

test("delivery-only summary requires both reads and preserves a failed read until retry succeeds", async () => {
  let rejectRead;
  let failed = true;
  const pendingRead = new Promise((_resolve, reject) => {
    rejectRead = reject;
  });
  const harnessed = harness({
    canView: false,
    canManage: false,
    deliveryConfigRead: () =>
      failed ? pendingRead : Promise.resolve({ maxKm: 12, zones: [] }),
  });
  const remote = [];
  harnessed.props.onRemoteStateChange = (state) => remote.push(state);
  const ui = await open(harnessed);
  try {
    await waitFor(() =>
      ui.$(".skit-savesum")?.textContent.includes("settings.kit.save.loading"),
    );
    assert.equal(harnessed.calls.branchReads, 0);
    assert.ok(
      !ui.$(".skit-savesum").textContent.includes("settings.kit.save.saved"),
    );
    await act(async () => rejectRead(new Error("delivery unavailable")));
    await waitFor(() =>
      ui.$(".skit-savesum")?.textContent.includes("settings.kit.save.unread"),
    );
    assert.equal(remote.at(-1), "failed");
    failed = false;
    await act(async () =>
      harnessed.client.refetchQueries({ queryKey: ["delivery", "config"] }),
    );
    await waitFor(() =>
      ui.$(".skit-savesum")?.textContent.includes("settings.kit.save.saved"),
    );
    assert.equal(remote.at(-1), "ready");
  } finally {
    await ui.screen.unmount();
    harnessed.client.clear();
  }
});

test("the owner sees the branch clock and the check, and every choice saves on the card", async () => {
  const harnessed = harness();
  const ui = await open(harnessed);
  try {
    await waitFor(() => ui.$(".ggen-hero"), "o heroi do Inicio");
    // Destinos: Inicio e Entregas; o Inicio responde sem clique.
    assert.deepEqual(
      ui.$$(".skit-navi").map((node) => node.dataset.area),
      ["inicio", "entregas"],
    );
    assert.match(ui.$(".ggen-hero__time").textContent, /^\d{2}:\d{2}$/);
    await waitFor(
      () => ui.$$(".ggen-check").length === 4,
      "as quatro linhas da conferencia",
    );
    assert.deepEqual(
      ui.$$(".ggen-check").map((node) => node.dataset.check),
      ["hora", "moeda", "idioma", "entregas"],
    );
    await waitFor(
      () => ui.$('.ggen-check[data-check="entregas"]').dataset.tone === "ok",
    );
    assert.ok(
      ui
        .$('.ggen-check[data-check="moeda"]')
        .textContent.includes("settings.config.fields.currency.options.brl"),
    );
    // Os tres cartoes, cada um com o valor atual.
    assert.deepEqual(
      ui.$$("[data-card]").map((node) => node.dataset.card),
      ["fuso", "moeda", "idioma"],
    );
    assert.ok(
      ui.$('[data-card="moeda"]').textContent.includes("settings.sensitive"),
    );

    // Cada painel desenha o campo DECLARADO em settings.config: as mesmas
    // opcoes, com os mesmos rotulos, sob o rotulo do campo (nenhuma segunda
    // lista). No cartao do Inicio, a ajuda de cada campo.
    assert.ok(
      ui
        .$('[data-card="fuso"]')
        .textContent.includes(fields.timezone.descriptionKey),
      "a ajuda do fuso, no cartao",
    );
    assert.ok(
      ui
        .$('[data-card="moeda"]')
        .textContent.includes("settings.config.warnings.currency"),
      "o aviso da moeda, no cartao",
    );
    for (const [panel, field] of [
      ["fuso", fields.timezone],
      ["moeda", fields.currency],
      ["idioma", fields.locale],
    ]) {
      await ui.openCard(panel);
      const group = ui
        .drawer()
        .querySelector('.skit-host:not([hidden]) [role="radiogroup"]');
      const radios = [...group.querySelectorAll('[role="radio"]')];
      assert.deepEqual(
        radios.map((node) => node.dataset.value),
        field.options.map((option) => option.value),
        panel + ": as opcoes do campo",
      );
      for (const [index, option] of field.options.entries())
        assert.ok(
          radios[index].textContent.includes(option.labelKey),
          panel + ": rotulo " + option.labelKey,
        );
      assert.equal(
        document.getElementById(group.getAttribute("aria-labelledby"))
          .textContent,
        field.labelKey,
      );
      // A ajuda do campo (a descricao de sempre) e lida com o grupo — em todo
      // tamanho: a linha "Vale em:" do cabecalho some no celular.
      const described = group
        .getAttribute("aria-describedby")
        .split(" ")
        .map((id) => document.getElementById(id)?.textContent ?? "");
      assert.ok(
        described.some((text) => text.includes(field.descriptionKey)),
        panel + ": a descricao do campo",
      );
      await click(
        ui
          .drawer()
          .querySelector('button[aria-label="settings.kit.drawer.close"]'),
      );
    }

    // Fuso: PERGUNTA no cartao (decisao de 11/10/2026) com as duas
    // consequencias; "Manter" nao grava; so o "sim" grava, e so o fuso.
    await ui.openCard("fuso");
    assert.equal(
      ui.drawer().querySelectorAll('.skit-host:not([hidden]) [role="radio"]')
        .length,
      3,
    );
    await click(ui.radio("America/Manaus"));
    const zoneAsk = ui.drawer().querySelector('.skit-confirm[role="group"]');
    assert.ok(zoneAsk, "o fuso pergunta no proprio cartao");
    assert.equal(
      zoneAsk.getAttribute("aria-label"),
      "settings.general.fuso.confirm.question",
    );
    for (const text of [
      'settings.general.fuso.confirm.store|{"zone":"settings.config.fields.timezone.options.manaus"}',
      "settings.general.fuso.confirm.devices",
      "settings.general.fuso.confirm.back",
    ])
      assert.ok(zoneAsk.textContent.includes(text), text);
    assert.equal(
      ui.$(".skit-preview .skit-pill").textContent,
      "settings.kit.preview.draft",
      "a previa mostra a hora pedida antes do sim",
    );
    await click(
      ui.button(
        'settings.general.fuso.confirm.keep|{"from":"settings.config.fields.timezone.options.saoPaulo"}',
      ),
    );
    assert.deepEqual(harnessed.calls.settings, [], "Manter nao grava");
    await click(ui.radio("America/Manaus"));
    await click(ui.button("settings.general.fuso.confirm.confirm"));
    await waitFor(
      () => harnessed.calls.settings.length === 1,
      "o PATCH do fuso",
    );
    assert.deepEqual(harnessed.calls.settings, [
      { timezone: "America/Manaus" },
    ]);
    await waitFor(
      () => ui.radio("America/Manaus").getAttribute("aria-checked") === "true",
    );
    await waitFor(
      () => ui.drawer().querySelector(".skit-fst--saved"),
      "Salvo no proprio campo",
    );
    assert.ok(
      ui
        .drawer()
        .querySelector(".skit-foot")
        .textContent.includes("settings.applied"),
      "a frase de sempre, no rodape",
    );

    // Moeda: pergunta no cartao com as frases de antes; Manter nao grava.
    await click(
      ui
        .drawer()
        .querySelector('button[aria-label="settings.kit.drawer.close"]'),
    );
    await ui.openCard("moeda");
    await click(ui.radio("USD"));
    const ask = ui.drawer().querySelector('.skit-confirm[role="group"]');
    assert.ok(ask, "a confirmacao no proprio cartao");
    for (const text of [
      'settings.currencyConfirm.from|{"from":"BRL","to":"USD"}',
      "settings.general.moeda.noConversion",
      'settings.currencyConfirm.everywhere|{"to":"USD"}',
      "settings.currencyConfirm.footnote",
    ])
      assert.ok(ask.textContent.includes(text), text);
    assert.equal(
      ui.$(".skit-preview .skit-pill").textContent,
      "settings.kit.preview.draft",
      "a previa mostra o pedido antes do sim",
    );
    await click(
      ui.button(
        'settings.general.moeda.keep|{"from":"settings.config.fields.currency.options.brl"}',
      ),
    );
    assert.equal(harnessed.calls.settings.length, 1, "Manter nao grava");
    await click(ui.radio("USD"));
    await click(ui.button("settings.currencyConfirm.confirm"));
    await waitFor(
      () => harnessed.calls.settings.length === 2,
      "o PATCH da moeda",
    );
    assert.deepEqual(harnessed.calls.settings[1], { currency: "USD" });

    // Idioma: troca o painel da equipe inteira, entao tambem pergunta.
    await click(
      ui
        .drawer()
        .querySelector('button[aria-label="settings.kit.drawer.close"]'),
    );
    await ui.openCard("idioma");
    await click(ui.radio("en-US"));
    assert.ok(
      ui
        .drawer()
        .querySelector(".skit-confirm")
        .textContent.includes("settings.general.idioma.confirm.question"),
    );
    await click(ui.button("settings.general.idioma.confirm.confirm"));
    await waitFor(
      () => harnessed.calls.settings.length === 3,
      "o PATCH do idioma",
    );
    assert.deepEqual(harnessed.calls.settings[2], { locale: "en-US" });
    // Cada gravacao reconhece o rascunho das outras secoes (sessao do painel).
    assert.equal(harnessed.calls.branchReads >= 1, true);
  } finally {
    await ui.screen.unmount();
    harnessed.client.clear();
  }
});

test("delivery lives in its own destination: both halves of the old card, each in its panel", async () => {
  const harnessed = harness();
  const ui = await open(harnessed);
  try {
    await waitFor(() => ui.$(".skit-navi"));
    await click(ui.$('.skit-navi[data-area="entregas"]'));
    await waitFor(() => ui.$('[data-card="saida"]'));
    assert.deepEqual(
      ui.$$("[data-card]").map((node) => node.dataset.card),
      ["saida", "faixas"],
    );
    await waitFor(() =>
      ui
        .$('[data-card="saida"]')
        .textContent.includes("Avenida Paulista, 1000"),
    );
    await waitFor(() =>
      ui
        .$('[data-card="faixas"]')
        .textContent.includes("settings.general.cards.faixasValue"),
    );
    // Ponto de saida: o formulario de sempre, em duas abas sobre o mesmo cartao.
    await ui.openCard("saida");
    assert.deepEqual(ui.drawer().querySelectorAll('[role="tab"]').length, 2);
    assert.ok(
      ui.drawer().querySelector(".dloc-form input"),
      "o campo de endereco",
    );
    assert.equal(
      ui.drawer().querySelector(".dloc-zones"),
      null,
      "as faixas ficam no outro painel",
    );
    assert.ok(
      ui
        .drawer()
        .querySelector(".skit-foot")
        .textContent.includes("settings.general.entregas.saidaHint"),
    );
    await click(
      ui.drawer().querySelector('[role="tab"][aria-selected="false"]'),
    );
    await waitFor(
      () =>
        ui.drawer().querySelector('[data-map="fixture"]')?.closest(".dloc-step")
          ?.hidden === false,
      "a aba do mapa",
    );
    // Faixas: a tabela de sempre, com o Salvar zonas de sempre.
    await click(
      ui
        .drawer()
        .querySelector('button[aria-label="settings.kit.drawer.close"]'),
    );
    await ui.openCard("faixas");
    await waitFor(
      () => ui.drawer().querySelectorAll(".dloc-zone").length === 2,
      "as duas faixas lidas",
    );
    assert.ok(
      ui.button("delivery.location.saveZones") ||
        ui
          .$$("button")
          .some((node) =>
            node.textContent.includes("delivery.location.saveZones"),
          ),
    );
    // A previa calcula a taxa com as faixas gravadas.
    assert.ok(
      ui
        .$(".skit-preview")
        .textContent.includes("settings.general.preview.deliveryTitle"),
    );
    assert.equal(harnessed.calls.zones.length, 0, "abrir nao grava nada");
  } finally {
    await ui.screen.unmount();
    harnessed.client.clear();
  }
});

test("a delivery edit can be discarded: the saved values come back, the 'not saved' mark leaves, nothing goes to the server", async () => {
  const harnessed = harness();
  const ui = await open(harnessed);
  const footer = () => ui.drawer().querySelector(".skit-foot");
  const discard = () =>
    [...footer().querySelectorAll("button")].find(
      (node) => node.textContent === "settings.kit.footer.discard",
    );
  const confirmDiscard = async () => {
    await click(discard());
    assert.ok(footer().querySelector('[role="alert"]'));
    await click(
      [...footer().querySelectorAll("button")].find(
        (node) => node.textContent === "settings.kit.footer.discardConfirm",
      ),
    );
  };
  try {
    await waitFor(() => ui.$(".skit-navi"));
    await click(ui.$('.skit-navi[data-area="entregas"]'));
    await waitFor(() => ui.$('[data-card="faixas"]'));

    // FAIXAS: mudar uma taxa e mudar de ideia.
    await ui.openCard("faixas");
    await waitFor(
      () => ui.drawer().querySelectorAll(".dloc-zone").length === 2,
      "as duas faixas lidas",
    );
    const fee = () =>
      ui
        .drawer()
        .querySelector(".skit-host:not([hidden]) .dloc-zone-fee input");
    const saved = fee().value;
    assert.ok(
      footer().textContent.includes("settings.general.entregas.faixasHint"),
    );
    assert.equal(
      Boolean(discard()),
      false,
      "sem edicao nao ha o que descartar",
    );
    await input(fee(), "R$ 7,77");
    await waitFor(() => discard(), "com edicao pendente aparece Descartar");
    assert.ok(
      footer().textContent.includes("settings.general.entregas.dirtyHint"),
      "o rodape diz que nao esta salvo",
    );
    assert.ok(
      ui.$(".skit-savesum").textContent.includes("settings.kit.save.draft"),
      "e o resumo tambem",
    );
    await confirmDiscard();
    await waitFor(
      () => fee() && fee().value === saved,
      "a taxa volta ao valor gravado",
    );
    await waitFor(() => !discard(), "Descartar some");
    assert.ok(
      footer().textContent.includes("settings.general.entregas.faixasHint"),
    );
    await waitFor(
      () =>
        ui.$(".skit-savesum").textContent.includes("settings.kit.save.saved"),
      "o resumo deixa de dizer 'Alteracao nao salva'",
    );
    // Uma faixa acrescentada tambem e descartada.
    await click(
      [...ui.drawer().querySelectorAll("button")].find((node) =>
        node.textContent.includes("delivery.location.addZone"),
      ),
    );
    await waitFor(
      () => ui.drawer().querySelectorAll(".dloc-zone").length === 3,
    );
    await confirmDiscard();
    await waitFor(
      () => ui.drawer().querySelectorAll(".dloc-zone").length === 2,
      "a faixa nova some",
    );
    assert.deepEqual(harnessed.calls.zones, [], "descartar nao grava nada");

    // PONTO DE SAIDA: digitar outro endereco e desistir.
    await click(
      ui
        .drawer()
        .querySelector('button[aria-label="settings.kit.drawer.close"]'),
    );
    await ui.openCard("saida");
    const address = () =>
      ui.drawer().querySelector(".skit-host:not([hidden]) .dloc-form input");
    await waitFor(
      () => address()?.value === "Avenida Paulista, 1000",
      "o endereco gravado",
    );
    await input(address(), "Rua Nova, 12");
    await waitFor(() => discard(), "Descartar aparece no ponto de saida");
    assert.ok(
      ui.$(".skit-savesum").textContent.includes("settings.kit.save.draft"),
    );
    await confirmDiscard();
    await waitFor(
      () => address()?.value === "Avenida Paulista, 1000",
      "o endereco volta ao gravado",
    );
    await waitFor(() => !discard());
    await waitFor(() =>
      ui.$(".skit-savesum").textContent.includes("settings.kit.save.saved"),
    );
    assert.deepEqual(harnessed.calls.origin, [], "nada foi ao servidor");
  } finally {
    await ui.screen.unmount();
    harnessed.client.clear();
  }

  // Quem so le nao edita, entao nao tem o que descartar.
  const reader = harness({ canManageDelivery: false });
  const readOnly = await open(reader);
  try {
    await waitFor(() => readOnly.$(".skit-navi"));
    await click(readOnly.$('.skit-navi[data-area="entregas"]'));
    await waitFor(() => readOnly.$('[data-card="faixas"]'));
    await readOnly.openCard("faixas");
    assert.equal(
      Boolean(
        [...readOnly.drawer().querySelectorAll(".skit-foot button")].find(
          (node) => node.textContent === "settings.kit.footer.discard",
        ),
      ),
      false,
    );
  } finally {
    await readOnly.screen.unmount();
    reader.client.clear();
  }
});

test("read-only sees but cannot change; delivery-only sees only deliveries; a missing origin is counted", async () => {
  const reader = harness({ canManage: false, canManageDelivery: false });
  let ui = await open(reader);
  try {
    await waitFor(() => ui.$(".ggen-hero"));
    assert.ok(
      ui.$(".ggen-readonly").textContent.includes("settings.kit.readOnly"),
    );
    assert.ok(
      ui.$(".skit-savesum").textContent.includes("settings.kit.save.readonly"),
    );
    await ui.openCard("moeda");
    assert.ok(ui.drawer().textContent.includes("settings.kit.readOnly"));
    assert.ok(
      ui
        .drawer()
        .querySelector(".skit-foot")
        .textContent.includes("settings.kit.footer.readOnly"),
      "o rodape nao promete gravar a quem so le",
    );
    assert.equal(
      ui
        .drawer()
        .querySelector(".skit-foot")
        .textContent.includes("settings.kit.footer.simple"),
      false,
    );
    assert.ok(ui.drawer().querySelectorAll('[role="radio"]').length === 3);
    assert.ok(
      [...ui.drawer().querySelectorAll('[role="radio"]')].every(
        (node) => node.disabled,
      ),
    );
    await click(ui.radio("EUR"));
    assert.deepEqual(reader.calls.settings, []);
  } finally {
    await ui.screen.unmount();
    reader.client.clear();
  }

  const courier = harness({
    canView: false,
    canManage: false,
    canManageDelivery: false,
  });
  ui = await open(courier);
  try {
    await waitFor(() => ui.$('[data-card="saida"]'));
    assert.deepEqual(
      ui.$$(".skit-navi").map((node) => node.dataset.area),
      ["entregas"],
    );
    assert.equal(ui.$('[data-card="fuso"]'), null);
    assert.equal(
      courier.calls.branchReads,
      0,
      "sem settings.view, a leitura das configuracoes nem sai",
    );
    await ui.openCard("saida");
    assert.ok(
      ui.drawer().textContent.includes("settings.general.entregas.readOnly"),
    );
    assert.equal(
      ui.drawer().querySelector(".dloc-form"),
      null,
      "sem delivery.config.manage, sem formulario",
    );
    assert.equal(
      ui.drawer().querySelectorAll('[role="tab"]').length,
      0,
      "uma aba so",
    );
  } finally {
    await ui.screen.unmount();
    courier.client.clear();
  }

  const noOrigin = harness({
    location: {
      name: "Filial",
      lat: null,
      lng: null,
      addressLabel: null,
      mapboxToken: null,
      deliveryConfig: { maxKm: 10, zones: [] },
    },
  });
  ui = await open(noOrigin);
  try {
    await waitFor(
      () => ui.$('.ggen-check[data-check="entregas"]')?.dataset.tone === "bad",
      "a conferencia acusa",
    );
    assert.ok(
      ui
        .$('.ggen-check[data-check="entregas"]')
        .textContent.includes("settings.general.home.delivery_missing"),
    );
    const count = ui.$('.skit-navi[data-area="entregas"] .skit-count--bad');
    assert.ok(count, "o trilho conta o problema");
    assert.equal(count.querySelector('[aria-hidden="true"]').textContent, "1");
    // A linha da conferencia abre o painel que resolve.
    await click(ui.$('.ggen-check[data-check="entregas"]'));
    await waitFor(() => ui.drawer().dataset.panel === "saida");
  } finally {
    await ui.screen.unmount();
    noOrigin.client.clear();
  }
});

test("'Tentar de novo' resends what the owner asked for, and the error leaves the screen when it works", async () => {
  const harnessed = harness();
  const ui = await open(harnessed);
  try {
    await waitFor(() => ui.$('[data-card="fuso"]'));
    await ui.openCard("fuso");
    // A janela de rollout responde 503: o motivo fica no campo.
    harnessed.control.failSave = "Servico temporariamente indisponivel.";
    await click(ui.radio("America/Manaus"));
    await click(ui.button("settings.general.fuso.confirm.confirm"));
    await waitFor(
      () => ui.drawer().querySelector(".skit-field__error"),
      "a recusa aparece no campo",
    );
    assert.deepEqual(harnessed.calls.settings, [
      { timezone: "America/Manaus" },
    ]);
    assert.ok(
      ui
        .drawer()
        .querySelector(".skit-field__error")
        .textContent.includes("Servico temporariamente indisponivel."),
    );
    assert.ok(
      ui.$(".skit-savesum").textContent.includes("settings.kit.save.error"),
    );
    assert.equal(
      ui.radio("America/Sao_Paulo").getAttribute("aria-checked"),
      "true",
      "o gravado continua marcado",
    );
    // O servidor volta: "Tentar de novo" manda o fuso PEDIDO, sem perguntar
    // de novo, e o erro sai da tela.
    harnessed.control.failSave = null;
    await click(ui.drawer().querySelector(".skit-field__retry"));
    await waitFor(
      () => harnessed.calls.settings.length === 2,
      "o segundo PATCH",
    );
    assert.deepEqual(
      harnessed.calls.settings[1],
      { timezone: "America/Manaus" },
      "com o valor pedido, nao o gravado",
    );
    await waitFor(
      () => ui.radio("America/Manaus").getAttribute("aria-checked") === "true",
    );
    assert.equal(
      Boolean(ui.drawer().querySelector(".skit-field__error")),
      false,
      "o erro some",
    );
    assert.ok(ui.drawer().querySelector(".skit-fst--saved"));
    assert.ok(
      ui.$(".skit-savesum").textContent.includes("settings.kit.save.savedAt"),
    );
  } finally {
    await ui.screen.unmount();
    harnessed.client.clear();
  }
});

test("a failed, offline or loading read is said on the phone too: no empty rows under 'Tudo salvo', no blank panel", async () => {
  const media = window.matchMedia;
  window.matchMedia = (query) => ({
    matches: true,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  });
  const harnessed = harness();
  harnessed.control.failRead = "Falha de leitura.";
  const ui = await open(harnessed);
  try {
    assert.equal(ui.$(".skit-shell").dataset.mobile, "true");
    // A leitura falhou: a fronteira aparece no Inicio do celular, com
    // "tentar de novo", e nenhuma linha sem valor e desenhada.
    await waitFor(
      () => ui.$('.skit-mhome [data-remote-state="failed"][role="alert"]'),
      "a falha de leitura aparece no celular",
    );
    assert.equal(
      ui.$$('.skit-mcard[data-panel="fuso"]').length,
      0,
      "sem linha vazia",
    );
    assert.equal(Boolean(ui.$(".ggen-mhero")), false);
    assert.equal(
      ui.$(".skit-savesum").textContent.includes("settings.kit.save.saved"),
      false,
      "nada de Tudo salvo sem leitura",
    );
    assert.ok(
      ui.$(".skit-savesum").textContent.includes("settings.kit.save.unread"),
    );
    // Entregas tem a sua leitura: o ladrilho continua la.
    assert.deepEqual(
      ui.$$(".skit-mtile").map((node) => node.dataset.area),
      ["entregas"],
    );
    // "Tentar de novo" rele; com a leitura, as linhas voltam COM valor.
    harnessed.control.failRead = null;
    await click(ui.$('.skit-mhome [data-remote-state="failed"] button'));
    await waitFor(
      () => ui.$('.skit-mcard[data-panel="fuso"]'),
      "as linhas voltam",
    );
    assert.deepEqual(
      ui.$$(".skit-mlist .skit-mcard").map((node) => node.dataset.panel),
      ["fuso", "moeda", "idioma"],
    );
    assert.ok(
      ui
        .$('.skit-mcard[data-panel="fuso"]')
        .textContent.includes(
          "settings.config.fields.timezone.options.saoPaulo",
        ),
      "com o valor atual",
    );
    assert.ok(
      ui
        .$('.skit-mcard[data-panel="moeda"]')
        .textContent.includes("settings.config.fields.currency.options.brl"),
    );
    assert.ok(ui.$(".ggen-mhero"), "e o heroi do celular");
    await waitFor(() =>
      ui.$(".skit-savesum").textContent.includes("settings.kit.save.saved"),
    );
    // A linha abre o painel como folha; sem rede, a folha diz por que travou.
    await click(ui.$('.skit-mcard[data-panel="fuso"]'));
    await waitFor(() => ui.drawer().dataset.panel === "fuso");
    assert.equal(
      Boolean(ui.drawer().querySelector(".skit-drawer__remote")),
      false,
    );
    await act(async () => {
      window.dispatchEvent(new window.Event("offline"));
    });
    await flush();
    assert.ok(
      ui
        .drawer()
        .querySelector(
          '.skit-drawer__remote [data-remote-state="offline-stale"]',
        ),
      "sem rede: o aviso no topo da folha",
    );
    assert.ok(
      [...ui.drawer().querySelectorAll('[role="radio"]')].every(
        (node) => node.disabled,
      ),
      "as opcoes travam",
    );
    assert.ok(
      ui
        .drawer()
        .querySelector(".skit-foot")
        .textContent.includes("settings.kit.footer.blocked"),
      "o rodape nao promete gravar",
    );
    await click(ui.radio("America/Manaus"));
    assert.deepEqual(
      harnessed.calls.settings,
      [],
      "nada grava sem leitura confirmada",
    );
    assert.ok(
      ui.$(".skit-savesum").textContent.includes("settings.kit.save.unread"),
    );
    await act(async () => {
      window.dispatchEvent(new window.Event("online"));
    });
  } finally {
    window.matchMedia = media;
    await ui.screen.unmount();
    harnessed.client.clear();
  }

  // No computador a mesma fronteira ocupa o lugar do quadro do Inicio.
  const desk = harness();
  desk.control.failRead = "Falha de leitura.";
  const wide = await open(desk);
  try {
    await waitFor(
      () => wide.$('.skit-boardwrap [data-remote-state="failed"]'),
      "a falha no palco",
    );
    assert.equal(
      wide.$('.skit-boardwrap [data-remote-state="failed"]').dataset.surface,
      "settings-general",
    );
    assert.equal(Boolean(wide.$('[data-card="fuso"]')), false);
    assert.ok(
      wide.$(".skit-savesum").textContent.includes("settings.kit.save.unread"),
    );
    // Entregas nao depende desta leitura: o quadro dela abre.
    await click(wide.$('.skit-navi[data-area="entregas"]'));
    await waitFor(
      () => wide.$('[data-card="saida"]'),
      "Entregas continua de pe",
    );
    assert.equal(Boolean(wide.$(".skit-boardwrap [data-remote-state]")), false);
  } finally {
    await wide.screen.unmount();
    desk.client.clear();
  }
});

test("a saved time zone remounts the app: the same panel reopens with 'Salvo as HH:MM', the applied sentence and the focus on the choice", async () => {
  const harnessed = harness({ sessionScope: "ana#1" });
  // settings-context.tsx: <div key={regionKey}>{children}</div>
  function App({ regionKey, ...props }) {
    return React.createElement(
      "div",
      { key: regionKey },
      React.createElement(harnessed.GeneralSettingsTab, props),
    );
  }
  const ui = await open(harnessed, App, {
    ...harnessed.props,
    regionKey: "pt-BR|BRL|America/Sao_Paulo",
  });
  try {
    await waitFor(() => ui.$('[data-card="fuso"]'));
    await ui.openCard("fuso");
    await frames(2);
    await click(ui.radio("America/Manaus"));
    await click(ui.button("settings.general.fuso.confirm.confirm"));
    await waitFor(() => harnessed.calls.settings.length === 1);
    await waitFor(
      () => ui.radio("America/Manaus").getAttribute("aria-checked") === "true",
    );
    assert.equal(
      document.activeElement,
      ui.radio("America/Manaus"),
      "depois do sim e durante a gravacao, o foco fica na opcao",
    );
    const before = ui.$(".skit-shell");

    // A regionalizacao relida traz o fuso novo: o app remonta.
    await ui.screen.render({
      ...harnessed.props,
      regionKey: "pt-BR|BRL|America/Manaus",
    });
    assert.notEqual(ui.$(".skit-shell"), before, "a aba remontou de verdade");
    assert.equal(ui.drawer().hidden, false, "o painel reabre");
    assert.equal(ui.drawer().dataset.panel, "fuso");
    await waitFor(() => ui.radio("America/Manaus"), "o corpo do painel chega");
    const stamp = ui.drawer().querySelector(".skit-fst--saved time");
    assert.ok(stamp, "Salvo, com a hora, no proprio campo");
    assert.ok(stamp.textContent.includes("settings.kit.field.savedTime"));
    assert.ok(
      ui.$(".skit-savesum").textContent.includes("settings.kit.save.savedAt"),
      "e no resumo, com a hora",
    );
    assert.ok(
      ui
        .drawer()
        .querySelector(".skit-foot")
        .textContent.includes("settings.applied"),
      "a frase de sempre, no rodape",
    );
    await frames(4);
    assert.equal(
      document.activeElement,
      ui.radio("America/Manaus"),
      "o foco volta para a opcao escolhida",
    );
    assert.equal(
      harnessed.calls.settings.length,
      1,
      "retomar nao grava de novo",
    );
  } finally {
    await ui.screen.unmount();
    harnessed.client.clear();
  }
});

test("leaving a panel open never leaks the pending question into the preview", async () => {
  const harnessed = harness();
  const ui = await open(harnessed);
  try {
    await waitFor(() => ui.$('[data-card="moeda"]'));
    await ui.openCard("moeda");
    await click(ui.radio("EUR"));
    assert.equal(
      ui.$(".skit-preview .skit-pill").textContent,
      "settings.kit.preview.draft",
    );
    await click(
      ui
        .drawer()
        .querySelector('button[aria-label="settings.kit.drawer.close"]'),
    );
    await flush();
    assert.equal(
      ui.$(".skit-preview .skit-pill").textContent,
      "settings.kit.preview.example",
      "fechar o painel desiste da pergunta",
    );
    assert.deepEqual(harnessed.calls.settings, []);
  } finally {
    await ui.screen.unmount();
    harnessed.client.clear();
  }
});

test("the clock texts are remembered by the minute: a re-render builds no formatter", () => {
  const regional = { timeZone: "America/Sao_Paulo", locale: "pt-BR" };
  const now = new Date("2026-10-06T15:41:10.000Z");
  const sameMinute = new Date("2026-10-06T15:41:50.000Z");
  const nextMinute = new Date("2026-10-06T15:42:00.000Z");
  const built = [];
  const Original = Intl.DateTimeFormat;
  // Conta as construcoes do formatador enquanto o mesmo minuto e pedido de novo.
  Intl.DateTimeFormat = function (...args) {
    built.push(args[0]);
    return new Original(...args);
  };
  Intl.DateTimeFormat.prototype = Original.prototype;
  Intl.DateTimeFormat.supportedLocalesOf = Original.supportedLocalesOf;
  try {
    const first = model.clockText(now, regional);
    const after = built.length;
    assert.equal(model.clockText(sameMinute, regional), first);
    assert.equal(
      model.longDateText(now, regional),
      model.longDateText(sameMinute, regional),
    );
    assert.equal(
      model.utcOffset(regional.timeZone, now),
      model.utcOffset(regional.timeZone, sameMinute),
    );
    model.clockText(sameMinute, regional);
    model.clockText(now, regional);
    const settled = built.length;
    model.clockText(sameMinute, regional);
    model.longDateText(sameMinute, regional);
    model.utcOffset(regional.timeZone, sameMinute);
    assert.equal(built.length, settled, "o mesmo minuto sai da memoria");
    assert.ok(after >= 0);
    assert.equal(first, "12:41");
    assert.equal(
      model.clockText(nextMinute, regional),
      "12:42",
      "o minuto seguinte e outro texto",
    );
  } finally {
    Intl.DateTimeFormat = Original;
  }
});
