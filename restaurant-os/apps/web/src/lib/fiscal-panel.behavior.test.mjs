import assert from "node:assert/strict";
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
import { loadCatalogWithParts } from "./locale-catalog.mjs";

/*
 * A ABA "NOTA FISCAL" MONTADA (nota fiscal, passo F1).
 *
 * O `FiscalPanel` real roda com react-query real, as contas reais de
 * `fiscal-view.ts` e o `Button` real; so o cliente HTTP (`fiscal-api.ts`) e
 * um servidor falso que guarda o que recebeu. O que se prova e o que a
 * pessoa ve e o que o servidor recebe:
 *
 *  - o estado em linguagem simples, o que falta como lista que LEVA ao lugar
 *    onde se resolve, e o que e do MaWall separado e sem botao;
 *  - o CEP que preenche o endereco e o IBGE, uma busca por CEP;
 *  - salvar manda so o que mudou, com a chave do gesto, e a recusa volta ao
 *    campo (no lugar, nunca em aviso flutuante);
 *  - a categoria editada no lugar manda o conjunto INTEIRO (inclusive o que
 *    o regime esconde) e acende so o que mudou; "Confirmar" grava o mesmo;
 *  - o CSV: previa linha a linha com o erro na propria linha, gravar travado
 *    enquanto houver erro, gravar com o hash da previa;
 *  - quem so ve nao encontra nenhum controle de gravacao;
 *  - nenhuma chave crua na tela, em pt-BR e en-US.
 */
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const i18next = require("i18next");
const h = React.createElement;

// O navegador tem `FileReader`; o Node nao. O do jsdom le o `File` do jsdom.
Object.defineProperty(globalThis, "FileReader", {
  configurable: true,
  value: window.FileReader,
});

const apiError = loadComponent("lib/api-error.ts");
const { ApiError } = apiError;

const keyT = (key, values) => {
  if (!values || typeof values !== "object") return key;
  const shown = Object.entries(values).filter(
    ([name]) => name !== "defaultValue",
  );
  return shown.length === 0
    ? key
    : `${key} ${shown.map(([name, value]) => `${name}=${value}`).join(" ")}`;
};

const FISCAL_CODE_FIELDS = [
  "ncm",
  "cfop",
  "csosn",
  "cstIcms",
  "cest",
  "origin",
  "unit",
  "cClassTrib",
  "cstIbsCbs",
];

const clone = (value) => structuredClone(value);

const FULL_CODES = {
  ncm: "22021000",
  cfop: "5102",
  csosn: "102",
  cstIcms: null,
  cest: null,
  origin: 0,
  unit: "UN",
  cClassTrib: null,
  cstIbsCbs: null,
};

function baseProfile(overrides = {}) {
  return {
    exists: true,
    cnpj: "11222333000181",
    stateRegistration: "110042490114",
    taxRegime: 1,
    legalName: "Cantina da Praca Ltda",
    tradeName: null,
    addressStreet: null,
    addressNumber: "10",
    addressComplement: null,
    addressDistrict: null,
    addressPostalCode: null,
    cityIbgeCode: null,
    cityName: null,
    state: null,
    nfceSeries: 1,
    sefazEnvironment: "HOMOLOGACAO",
    serviceFeeMode: "OMIT",
    deliveryFeeMode: "OTHER_EXPENSES",
    residualLineMode: "OTHER_EXPENSES",
    nonProductLineCodes: null,
    missingFields: ["addressStreet"],
    issuerProvider: "FOCUS_NFE",
    issuerCompanyRegistered: false,
    certificateValidUntil: null,
    issuanceEnabledAt: null,
    updatedAt: "2026-10-16T12:00:00.000Z",
    ceiling: {
      open: false,
      environment: "homologation",
      productionAllowed: false,
    },
    ...overrides,
  };
}

function baseReadiness(overrides = {}) {
  return {
    state: "NOT_ENABLED",
    cadastroComplete: false,
    blockers: [
      {
        code: "PROFILE_INCOMPLETE",
        owner: "BRANCH",
        fields: ["addressStreet", "cityName"],
      },
      {
        code: "CODES_TO_CONFIRM",
        owner: "BRANCH",
        count: 1,
        categories: 1,
        products: 0,
        affectedProducts: 3,
      },
      { code: "CERTIFICATE_MISSING", owner: "BRANCH" },
      { code: "PROVIDER_COMPANY_MISSING", owner: "BRANCH" },
      { code: "GLOBAL_CEILING_CLOSED", owner: "MAWALL" },
    ],
    profile: {
      exists: true,
      missingFields: ["addressStreet", "cityName"],
      taxRegime: 1,
      sefazEnvironment: "HOMOLOGACAO",
      certificateValidUntil: null,
      issuanceEnabledAt: null,
    },
    products: {
      active: 4,
      covered: 3,
      missingCount: 1,
      missing: [
        {
          productId: "p9",
          name: "X-Salada",
          categoryId: "c2",
          categoryName: "Lanches",
          reason: "MISSING_FIELDS",
          missingFields: ["ncm", "csosn"],
        },
      ],
      truncated: false,
    },
    categories: { total: 2, withCodes: 1, toConfirm: 1 },
    ceiling: {
      open: false,
      environment: "homologation",
      productionAllowed: false,
    },
    ...overrides,
  };
}

function baseCodes() {
  return {
    taxRegime: 1,
    categories: [
      {
        categoryId: "c1",
        name: "Bebidas",
        isActive: true,
        codes: { ...FULL_CODES, cClassTrib: "000001" },
        source: "SUGGESTED",
        confirmedAt: null,
        toConfirm: true,
        updatedAt: "2026-10-16T12:00:00.000Z",
        productCount: 3,
      },
      {
        categoryId: "c2",
        name: "Lanches",
        isActive: true,
        codes: null,
        source: null,
        confirmedAt: null,
        toConfirm: false,
        updatedAt: null,
        productCount: 1,
      },
    ],
    products: [],
  };
}

function fakeServer(options = {}) {
  const calls = [];
  let keys = 0;
  // Falhas que acontecem UMA vez, na ordem (o timeout antes da retentativa).
  const once = {
    profile: [...(options.profileFailures ?? [])],
    category: [...(options.categoryFailures ?? [])],
    import: [...(options.importFailures ?? [])],
  };
  const state = {
    readiness: options.readiness ?? baseReadiness(),
    profile: options.profile ?? baseProfile(),
    codes: options.codes ?? baseCodes(),
  };
  const api = {
    registerFiscalCompany: async (_token, body) => {
      calls.push(["register", clone(body)]);
      return {
        dryRun: body.dryRun,
        companyRef: "fixture-company",
        certificateCnpjMismatch: false,
        tokenVariables: [],
      };
    },
    readFiscalAlerts: async () => ({
      checkedAt: "2026-10-17T12:00:00Z",
      certificate: null,
      alerts: [],
      truncated: false,
    }),
    FISCAL_CODE_FIELDS,
    fiscalGestureKey: (command) => `fiscal.${command}.gesture-${(keys += 1)}`,
    listFiscalDocuments: async (_token, day) => ({
      day: day ?? "2026-10-17",
      timezone: "America/Sao_Paulo",
      documents: [],
      truncated: false,
      totals: {},
    }),
    readFiscalReadiness: async () => {
      if (options.readinessError) throw options.readinessError;
      return clone(state.readiness);
    },
    readFiscalProfile: async () => clone(state.profile),
    listFiscalCodes: async () => clone(state.codes),
    lookupFiscalCompany: async (_token, cnpj) => {
      calls.push(["company", cnpj]);
      return options.companyLookup(cnpj);
    },
    lookupFiscalPostalCode: async (_token, postalCode) => {
      calls.push(["lookup", postalCode]);
      return (
        options.postal?.(postalCode) ?? {
          postalCode,
          street: "Avenida Rio Branco",
          district: "Centro",
          cityName: "Rio de Janeiro",
          state: "RJ",
          cityIbgeCode: "3304557",
        }
      );
    },
    updateFiscalProfile: async (_token, patch, key) => {
      calls.push(["profile", clone(patch), key]);
      const failure = once.profile.shift();
      if (failure) throw failure;
      if (options.profileError) throw options.profileError;
      state.profile = {
        ...state.profile,
        ...patch,
        updatedAt: `2026-10-16T12:00:0${calls.length}.000Z`,
      };
      return clone(state.profile);
    },
    putCategoryFiscalCodes: async (_token, categoryId, body, key) => {
      calls.push(["category", categoryId, clone(body), key]);
      const failure = once.category.shift();
      if (failure) throw failure;
      if (options.categoryError) throw options.categoryError;
      const row = state.codes.categories.find(
        (item) => item.categoryId === categoryId,
      );
      Object.assign(row, {
        codes: { ...body, origin: body.origin ?? null },
        source: "MANUAL",
        confirmedAt: "2026-10-16T13:00:00.000Z",
        toConfirm: false,
      });
      const { productCount: _count, ...view } = row;
      return { action: "UPDATE", ...clone(view) };
    },
    previewFiscalImport: async (_token, csv) => {
      calls.push(["preview", csv]);
      return clone(options.preview(csv));
    },
    importFiscalCodes: async (_token, csv, sha256, key) => {
      calls.push(["import", csv, sha256, key]);
      const failure = once.import.shift();
      if (failure) throw failure;
      return clone({ ...options.preview(csv), applied: true });
    },
  };
  return { api, calls, state };
}

async function openPanel({
  canManage = true,
  t = keyT,
  loads = true,
  onLocalDraftChange,
  ...options
} = {}) {
  const server = fakeServer(options);
  const { FiscalPanel } = loadComponent(
    "components/settings/fiscal/FiscalPanel.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t }) },
      "../../../auth/permissions": {
        usePermissions: () => ({ can: () => canManage }),
      },
      "../../../lib/fiscal-api": server.api,
      "../../../lib/api-error": apiError,
      // Ligar a nota e as notas do dia formatam data e dinheiro; aqui sem i18n.
      "../../../ui/formatters": {
        formatCurrency: (cents) => `R$ ${(cents / 100).toFixed(2)}`,
        formatDate: (value, timeZone) => {
          assert.equal(
            timeZone,
            "UTC",
            "vigencia civil nao muda com o fuso do aparelho",
          );
          return String(value);
        },
        formatDateTime: (value) => String(value),
        formatTime: (value) => String(value),
      },
    },
  );
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const view = await mount(
    FiscalPanel,
    { token: "fixture", canManage, onLocalDraftChange },
    (child) => h(QueryClientProvider, { client }, child),
  );
  const q = (selector) => view.element.querySelector(selector);
  const all = (selector) => [...view.element.querySelectorAll(selector)];
  if (loads)
    await waitFor(
      () => q(".fsc-codes") && q(".fsc-profile"),
      "o painel nao montou",
    );
  const field = (label) => {
    const target = all(".fsc-field__label").find(
      (node) => node.textContent === label,
    );
    assert.ok(target, `campo ${label} nao existe`);
    return document.getElementById(target.getAttribute("for"));
  };
  return {
    ...view,
    ...server,
    client,
    q,
    all,
    field,
    of: (name) => server.calls.filter(([kind]) => kind === name),
    async cleanup() {
      await view.unmount();
      client.clear();
    },
  };
}

test("profile response preserves edits made during PATCH and reports remaining local draft", async () => {
  const dirty = [];
  const panel = await openPanel({
    onLocalDraftChange: (value) => dirty.push(value),
  });
  try {
    const release = gated(panel, "updateFiscalProfile");
    await input(panel.field("fiscal.profile.labels.legalName"), "Sent name");
    await click(panel.q(".fsc-profile button[type=submit]"));
    await waitFor(
      () =>
        panel.q(".fsc-profile button[type=submit]").dataset.state === "loading",
    );
    await input(panel.field("fiscal.profile.labels.legalName"), "Next name");
    await input(
      panel.field("fiscal.profile.labels.tradeName"),
      "New trade name",
    );
    await release();
    await waitFor(
      () =>
        panel.q(".fsc-profile .fsc-notice")?.textContent ===
        "fiscal.profile.savedWithDraft",
    );
    assert.deepEqual(panel.of("profile")[0][1], { legalName: "Sent name" });
    assert.equal(
      panel.field("fiscal.profile.labels.legalName").value,
      "Next name",
    );
    assert.equal(
      panel.field("fiscal.profile.labels.tradeName").value,
      "New trade name",
    );
    assert.equal(dirty.at(-1), true);
    await click(panel.q(".fsc-profile button[type=submit]"));
    await waitFor(
      () =>
        panel.q(".fsc-profile .fsc-notice")?.textContent ===
        "fiscal.profile.saved",
    );
    assert.deepEqual(panel.of("profile")[1][1], {
      legalName: "Next name",
      tradeName: "New trade name",
    });
    await waitFor(() => dirty.at(-1) === false);
  } finally {
    await panel.cleanup();
  }
});

test("certificate validation keeps local secrets; accepted registration clears every credential and the dirty flag", async () => {
  const dirty = [];
  const panel = await openPanel({
    onLocalDraftChange: (value) => dirty.push(value),
  });
  try {
    await click(panel.all(".fsc-setup-nav button")[1]);
    const picker = panel.q('.fsc-activation input[type="file"]');
    const file = new window.File(["fixture-certificate"], "fixture.pfx", {
      type: "application/x-pkcs12",
    });
    Object.defineProperty(picker, "files", {
      configurable: true,
      value: [file],
    });
    await act(async () =>
      picker.dispatchEvent(new window.Event("change", { bubbles: true })),
    );
    await input(panel.field("fiscal.activation.password"), "fixture-password");
    await input(panel.field("fiscal.activation.cscId"), "123456");
    await input(panel.field("fiscal.activation.cscCode"), "fixture-csc");
    await click(panel.all(".fsc-setup-nav button")[0]);
    assert.equal(panel.q('[data-fiscal-step="credentials"]').hidden, true);
    await click(panel.all(".fsc-setup-nav button")[1]);
    assert.equal(
      panel.field("fiscal.activation.password").value,
      "fixture-password",
      "returning to an opened credential step preserves genuine unsaved secrets",
    );
    assert.equal(dirty.at(-1), true);
    const validate = panel
      .all(".fsc-activation button")
      .find((button) => button.textContent === "fiscal.activation.validate");
    await click(validate);
    await waitFor(
      () => panel.of("register").length === 1 && !validate.disabled,
    );
    assert.equal(
      panel.field("fiscal.activation.password").value,
      "fixture-password",
    );
    assert.equal(panel.field("fiscal.activation.cscCode").value, "fixture-csc");
    assert.equal(dirty.at(-1), true);
    await click(panel.q('.fsc-activation button[type="submit"]'));
    await waitFor(
      () =>
        panel.of("register").length === 2 &&
        panel.field("fiscal.activation.password").value === "",
    );
    for (const label of [
      "fiscal.activation.password",
      "fiscal.activation.cscId",
      "fiscal.activation.cscCode",
    ])
      assert.equal(panel.field(label).value, "", label);
    assert.equal(picker.value, "");
    assert.equal(
      panel.q('.fsc-activation button[type="submit"]').disabled,
      true,
    );
    await waitFor(() => dirty.at(-1) === false);
    assert.equal(panel.of("register")[0][1].dryRun, true);
    assert.equal(panel.of("register")[1][1].dryRun, false);
  } finally {
    await panel.cleanup();
  }
  assert.equal(dirty.at(-1), false);
});

test("category edits and an unapplied CSV participate in local exit protection", async () => {
  const dirty = [];
  const panel = await openPanel({
    preview: previewFor,
    onLocalDraftChange: (value) => dirty.push(value),
  });
  try {
    await click(
      panel.q('tr[id$="-row-c2"] button[aria-label^="fiscal.codes.editAria"]'),
    );
    await input(panel.field("fiscal.fields.ncm"), "2106.90.90");
    await waitFor(() => dirty.at(-1) === true);
    await click(
      panel
        .all('tr[id$="-row-c2"] form button')
        .find((node) => node.textContent === "fiscal.codes.cancel"),
    );
    await waitFor(() => dirty.at(-1) === false);
    await choose(panel, "draft.csv", "produto_id,ncm\np1,22021000");
    await waitFor(() => dirty.at(-1) === true);
    await waitFor(() => panel.q(".fsc-csv-lines"));
    await click(
      panel
        .all(".fsc-import button")
        .find((node) => node.textContent === "fiscal.import.discard"),
    );
    await waitFor(() => dirty.at(-1) === false);
  } finally {
    await panel.cleanup();
  }
});

/* ------------------------------- estado ------------------------------- */

test("nao ligada: frase simples, o que falta leva ao lugar, o do MaWall fica sem botao", async () => {
  const panel = await openPanel();
  const status = panel.q(".fsc-status");
  assert.equal(status.dataset.fiscalState, "NOT_ENABLED");
  assert.equal(
    status.querySelector("h3").textContent,
    "fiscal.state.NOT_ENABLED.title",
  );
  assert.ok(
    status.textContent.includes("fiscal.panel.optional"),
    "a nota aparece como opcional",
  );

  const [branch, mawall] = panel.all(".fsc-todo");
  const branchItems = [...branch.querySelectorAll(".fsc-todo__list > li")];
  assert.equal(branchItems.length, 4);
  // Emitente e codigos levam ao bloco; o certificado leva ao "Ligar a nota".
  assert.deepEqual(
    branchItems.map((item) => item.firstElementChild.tagName),
    ["BUTTON", "BUTTON", "BUTTON", "BUTTON"],
  );
  assert.match(
    branchItems[0].textContent,
    /PROFILE_INCOMPLETE\.detail count=2 fields=fiscal\.profile\.labels\.addressStreet, fiscal\.profile\.labels\.cityName/,
  );
  assert.ok(mawall.classList.contains("is-mawall"));
  assert.equal(
    mawall.querySelectorAll("button").length,
    0,
    "o restaurante nao ganha tarefa do MaWall",
  );
  assert.equal(mawall.querySelectorAll("li").length, 1);

  // O trilho: nada concluido, a etapa atual e o cadastro.
  const steps = panel.all(".fsc-track__step");
  assert.deepEqual(
    steps.map((step) => step.getAttribute("aria-current")),
    ["step", null, null],
  );
  // Os contadores dizem o que existe: 3 de 4 produtos, 1 de 2 categorias.
  const values = panel
    .all(".fsc-meter .ros-roll-sr")
    .map((node) => node.textContent);
  assert.deepEqual(values, [
    "fiscal.counters.of covered=3 total=4",
    "fiscal.counters.of covered=1 total=2",
    "1",
  ]);
  await panel.cleanup();
});

test("Resolver leva o foco ao bloco que resolve e o acende uma vez", async () => {
  const panel = await openPanel();
  const [completeProfile, confirmCodes] = panel.all("button.fsc-todo__item");
  await click(completeProfile);
  assert.equal(document.activeElement.textContent, "fiscal.profile.title");
  assert.ok(
    document.activeElement.closest(".fsc-slot").classList.contains("is-called"),
  );

  await click(confirmCodes);
  assert.equal(document.activeElement.textContent, "fiscal.codes.title");
  assert.ok(
    document.activeElement.closest(".fsc-slot").classList.contains("is-called"),
  );
  await panel.cleanup();
});

test("pronta para ligar: a lampada acende, nada falta e o trilho chega na ultima etapa", async () => {
  const panel = await openPanel({
    readiness: baseReadiness({
      state: "READY_TO_ENABLE",
      cadastroComplete: true,
      blockers: [],
      products: {
        active: 4,
        covered: 4,
        missingCount: 0,
        missing: [],
        truncated: false,
      },
      categories: { total: 2, withCodes: 2, toConfirm: 0 },
    }),
  });
  const status = panel.q(".fsc-status");
  assert.ok(status.classList.contains("is-ready_to_enable"));
  assert.equal(
    status.querySelector("h3").textContent,
    "fiscal.state.READY_TO_ENABLE.title",
  );
  assert.equal(status.textContent.includes("fiscal.panel.optional"), false);
  assert.ok(
    panel.q(".fsc-todo__none").textContent.includes("fiscal.blockers.none"),
  );
  assert.deepEqual(
    panel
      .all(".fsc-track__step")
      .map((step) => [
        step.classList.contains("is-done"),
        step.getAttribute("aria-current"),
      ]),
    [
      [true, null],
      [true, null],
      [false, "step"],
    ],
  );
  assert.equal(
    panel.q(".fsc-bar__fill").style.getPropertyValue("--fsc-fill"),
    "1",
  );
  await panel.cleanup();
});

const NINE_MISSING = [
  "cnpj",
  "stateRegistration",
  "legalName",
  "addressStreet",
  "addressNumber",
  "addressDistrict",
  "addressPostalCode",
  "cityName",
  "state",
];

for (const [locale, expected] of [
  ["pt-BR", "Faltam 9 campos: CNPJ, Inscrição estadual e mais 7."],
  ["en-US", "9 fields missing: CNPJ, State registration and 7 more."],
]) {
  test(`${locale}: muitos campos faltando cabem em duas linhas pela frase, nao pelo corte`, async () => {
    const t = await translator(locale);
    const readiness = baseReadiness();
    readiness.blockers[0] = {
      code: "PROFILE_INCOMPLETE",
      owner: "BRANCH",
      fields: NINE_MISSING,
    };
    const panel = await openPanel({ t, readiness });
    const [branch] = panel.all(".fsc-todo");
    const first = branch.querySelector(
      ".fsc-todo__list > li .fsc-todo__copy small",
    );
    // Dois nomes e "e mais N": a 360-390px a frase cabe sem reticencias.
    assert.equal(first.textContent, expected);
    await panel.cleanup();
  });
}

test("leitura recusada por falta de filial: a aba diz o que fazer, nao so 'tente de novo'", async () => {
  const t = (key, values) =>
    key === "fiscal.errors.ACTIVE_BRANCH_REQUIRED"
      ? "Escolha uma filial (copy)"
      : keyT(key, values);
  const panel = await openPanel({
    t,
    loads: false,
    readinessError: new ApiError("x", 400, {
      code: "ACTIVE_BRANCH_REQUIRED",
      message: "Selecione uma filial.",
    }),
  });
  await waitFor(
    () => panel.q(".fsc-state p")?.textContent === "Escolha uma filial (copy)",
    "a recusa nao chegou a tela",
  );
  assert.equal(panel.q(".fsc-state button").textContent, "fiscal.panel.retry");
  await panel.cleanup();
});

test("leitura que falhou sem codigo fiscal: cai no texto de sempre", async () => {
  const panel = await openPanel({
    loads: false,
    readinessError: new ApiError("x", 400, { message: "Mensagem tecnica." }),
  });
  await waitFor(() => panel.q(".fsc-state p"), "a falha nao apareceu");
  assert.equal(panel.q(".fsc-state button").textContent, "fiscal.panel.retry");
  await panel.cleanup();
});

/* ------------------------------- emitente ------------------------------- */

test("o CEP preenche rua, bairro, cidade, UF e o IBGE, com uma busca por CEP", async () => {
  const panel = await openPanel();
  const cep = panel.field("fiscal.profile.labels.addressPostalCode");
  await input(cep, "20040002");
  await waitFor(
    () => panel.field("fiscal.profile.labels.cityIbgeCode").value === "3304557",
  );
  assert.deepEqual(panel.of("lookup"), [["lookup", "20040002"]]);
  assert.equal(cep.value, "20040-002", "a mascara de leitura entra no campo");
  assert.equal(
    panel.field("fiscal.profile.labels.addressStreet").value,
    "Avenida Rio Branco",
  );
  assert.equal(panel.field("fiscal.profile.labels.state").value, "RJ");
  // Os campos preenchidos acendem no lugar; o CEP diz o que fez.
  const lit = panel.all(".fsc-field.is-filled input").map((node) => node.value);
  assert.deepEqual(lit, [
    "Avenida Rio Branco",
    "Centro",
    "Rio de Janeiro",
    "RJ",
    "3304557",
  ]);
  assert.ok(
    cep
      .closest(".fsc-field")
      .textContent.includes("fiscal.profile.postal.found"),
  );

  // O mesmo CEP de novo nao busca de novo.
  await input(cep, "20040-00");
  await input(cep, "20040-002");
  assert.equal(panel.of("lookup").length, 1);
  await panel.cleanup();
});

test("CEP sem codigo IBGE: a tela pede para conferir a cidade em vez de inventar", async () => {
  const panel = await openPanel({
    postal: (postalCode) => ({
      postalCode,
      street: null,
      district: null,
      cityName: "Brasilia",
      state: "DF",
      cityIbgeCode: null,
    }),
  });
  await input(
    panel.field("fiscal.profile.labels.addressPostalCode"),
    "70040-010",
  );
  const ibge = panel.field("fiscal.profile.labels.cityIbgeCode");
  await waitFor(() =>
    ibge.closest(".fsc-field").textContent.includes("ibgeMissing"),
  );
  assert.equal(ibge.value, "");
  await panel.cleanup();
});

const RIO = {
  street: "Avenida Rio Branco",
  district: "Centro",
  cityName: "Rio de Janeiro",
  state: "RJ",
  cityIbgeCode: "3304557",
};

test("o CEP que falhou busca de novo quando a pessoa redigita o mesmo numero", async () => {
  let tries = 0;
  const panel = await openPanel({
    postal: (postalCode) => {
      tries += 1;
      if (tries === 1) {
        throw new ApiError("indisponivel", 503, {
          code: "FISCAL_POSTAL_CODE_UNAVAILABLE",
        });
      }
      return { postalCode, ...RIO };
    },
  });
  const cep = panel.field("fiscal.profile.labels.addressPostalCode");
  const ibge = panel.field("fiscal.profile.labels.cityIbgeCode");
  await input(cep, "20040002");
  await waitFor(
    () =>
      panel.of("lookup").length === 1 &&
      !cep
        .closest(".fsc-field")
        .textContent.includes("fiscal.profile.postal.searching"),
    "a primeira busca nao terminou",
  );
  assert.equal(ibge.value, "", "a busca que falhou nao preenche nada");
  assert.equal(
    cep
      .closest(".fsc-field")
      .textContent.includes("fiscal.profile.postal.found"),
    false,
  );

  // "Tente de novo": apagar e redigitar o MESMO CEP busca outra vez.
  await input(cep, "20040-00");
  await input(cep, "20040-002");
  await waitFor(
    () => ibge.value === "3304557",
    "a segunda busca nao preencheu",
  );
  assert.deepEqual(panel.of("lookup"), [
    ["lookup", "20040002"],
    ["lookup", "20040002"],
  ]);
  // O que respondeu fica lembrado: de novo o mesmo CEP, nenhuma busca nova.
  await input(cep, "20040-00");
  await input(cep, "20040-002");
  assert.equal(panel.of("lookup").length, 2);
  await panel.cleanup();
});

test("duas buscas que se cruzam: a resposta do CEP velho nao pinta por cima", async () => {
  let release;
  const slow = new Promise((resolve) => {
    release = resolve;
  });
  const panel = await openPanel({
    postal: (postalCode) =>
      postalCode === "20040002"
        ? slow.then(() => ({ postalCode, ...RIO }))
        : {
            postalCode,
            street: "Praca da Se",
            district: "Se",
            cityName: "Sao Paulo",
            state: "SP",
            cityIbgeCode: "3550308",
          },
  });
  const cep = panel.field("fiscal.profile.labels.addressPostalCode");
  const street = panel.field("fiscal.profile.labels.addressStreet");
  const ibge = panel.field("fiscal.profile.labels.cityIbgeCode");
  await input(cep, "20040002");
  await input(cep, "01001000");
  await waitFor(() => ibge.value === "3550308", "a busca nova nao preencheu");
  // A resposta do CEP anterior chega depois: o endereco continua o do CEP
  // que esta no campo.
  await act(async () => {
    release();
    await slow;
  });
  await flush();
  assert.equal(street.value, "Praca da Se");
  assert.equal(ibge.value, "3550308");
  assert.equal(panel.field("fiscal.profile.labels.state").value, "SP");
  assert.deepEqual(
    panel.of("lookup").map(([, postalCode]) => postalCode),
    ["20040002", "01001000"],
  );
  await panel.cleanup();
});

const TIMEOUT = () => new ApiError("timeout", 0, null, "timeout", "timeout");
// O que o kernel de idempotencia responde quando o primeiro pedido ainda roda.
const PENDING = () =>
  new ApiError("x", 409, {
    code: "IDEMPOTENCY_COMMAND_PENDING",
    message: "O comando esta em processamento. Repita com a mesma chave.",
  });

// O lampejo e o "Confirmado." vivem o tempo do hold (timer real).
async function until(check, message, ms = 3000) {
  const deadline = Date.now() + ms;
  while (!check()) {
    assert.ok(Date.now() < deadline, message);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
  }
}

test("timeout ao salvar: a retentativa leva a MESMA chave; o gesto seguinte, outra", async () => {
  const panel = await openPanel({ profileFailures: [TIMEOUT()] });
  const legalName = panel.field("fiscal.profile.labels.legalName");
  await input(legalName, "Cantina Nova Ltda");
  await click(panel.q(".fsc-profile button[type=submit]"));
  await waitFor(
    () => panel.q(".fsc-profile .fsc-notice")?.getAttribute("role") === "alert",
    "o timeout nao apareceu no formulario",
  );
  await click(panel.q(".fsc-profile button[type=submit]"));
  await waitFor(
    () =>
      panel.q(".fsc-profile .fsc-notice")?.textContent ===
      "fiscal.profile.saved",
  );
  const [first, retry] = panel.of("profile");
  assert.deepEqual(retry[1], first[1], "o mesmo pedido");
  assert.equal(
    retry[2],
    first[2],
    "a mesma chave: o servidor que ja gravou devolve a primeira resposta",
  );
  await panel.cleanup();
});

test("timeout e depois outro rascunho: o pedido mudou, a chave e nova", async () => {
  const panel = await openPanel({ profileFailures: [TIMEOUT()] });
  const legalName = panel.field("fiscal.profile.labels.legalName");
  await input(legalName, "Cantina Nova Ltda");
  await click(panel.q(".fsc-profile button[type=submit]"));
  await waitFor(
    () => panel.q(".fsc-profile .fsc-notice")?.getAttribute("role") === "alert",
  );
  await input(legalName, "Cantina Outra Ltda");
  await click(panel.q(".fsc-profile button[type=submit]"));
  await waitFor(() => panel.of("profile").length === 2);
  const [first, changed] = panel.of("profile");
  assert.deepEqual(changed[1], { legalName: "Cantina Outra Ltda" });
  assert.notEqual(
    changed[2],
    first[2],
    "a chave velha com corpo novo seria recusada pelo servidor",
  );
  await panel.cleanup();
});

test("a recusa nomeada fecha o gesto: tentar de novo e outro gesto", async () => {
  const panel = await openPanel({
    profileFailures: [
      // A recusa real do servidor (`enabledProfileLocked`): codigo e campos.
      new ApiError("x", 409, {
        code: "FISCAL_ENABLED_PROFILE_LOCKED",
        message: "Nota ligada: estes dados nao podem ficar vazios nem mudar.",
        fields: ["cnpj"],
      }),
    ],
  });
  await input(
    panel.field("fiscal.profile.labels.legalName"),
    "Cantina Nova Ltda",
  );
  await click(panel.q(".fsc-profile button[type=submit]"));
  await waitFor(
    () => panel.q(".fsc-profile .fsc-notice")?.getAttribute("role") === "alert",
  );
  // O campo travado fica marcado no lugar, com o motivo LOCKED.
  const cnpj = panel.field("fiscal.profile.labels.cnpj");
  assert.equal(cnpj.getAttribute("aria-invalid"), "true");
  assert.ok(cnpj.closest(".fsc-field").classList.contains("is-invalid"));
  assert.equal(
    cnpj.closest(".fsc-field").querySelector(".fsc-field__hint").textContent,
    "fiscal.profile.reasons.LOCKED",
  );
  await click(panel.q(".fsc-profile button[type=submit]"));
  await waitFor(() => panel.of("profile").length === 2);
  const [refused, again] = panel.of("profile");
  assert.notEqual(again[2], refused[2]);
  await panel.cleanup();
});

test("salvar manda so o que mudou, com a chave do gesto, e confirma no proprio formulario", async () => {
  const panel = await openPanel();
  await input(
    panel.field("fiscal.profile.labels.legalName"),
    "Cantina Nova Ltda",
  );
  await input(panel.field("fiscal.profile.labels.addressStreet"), "Rua B");
  await click(panel.q(".fsc-profile button[type=submit]"));
  await waitFor(() => panel.q(".fsc-profile .fsc-notice"));
  const [[, patch, key]] = panel.of("profile");
  assert.deepEqual(patch, {
    legalName: "Cantina Nova Ltda",
    addressStreet: "Rua B",
  });
  assert.match(key, /^fiscal\.profile\.gesture-\d+$/);
  const notice = panel.q(".fsc-profile .fsc-notice");
  assert.equal(notice.getAttribute("role"), "status");
  assert.equal(notice.textContent, "fiscal.profile.saved");
  assert.ok(
    notice.closest(".fsc-form__foot"),
    "o aviso mora no rodape do formulario",
  );
  // O botao confirma no lugar (estado de sucesso do Button), sem aviso flutuante.
  assert.equal(
    panel.q(".fsc-profile button[type=submit]").dataset.state,
    "success",
  );
  await panel.cleanup();
});

test("o formulario reenviado sem mudanca nao grava e diz por que", async () => {
  const panel = await openPanel();
  await click(panel.q(".fsc-profile button[type=submit]"));
  await waitFor(() => panel.q(".fsc-profile .fsc-notice"));
  assert.equal(
    panel.q(".fsc-profile .fsc-notice").textContent,
    "fiscal.profile.nothing",
  );
  assert.equal(panel.of("profile").length, 0);
  await panel.cleanup();
});

test("a recusa do servidor volta ao campo que ela aponta", async () => {
  const panel = await openPanel({
    profileError: new ApiError("Confira", 400, {
      code: "FISCAL_PROFILE_INVALID",
      message: "Confira os campos marcados do emitente.",
      fields: [{ field: "cnpj", reason: "CNPJ_INVALID" }],
    }),
  });
  const cnpj = panel.field("fiscal.profile.labels.cnpj");
  await input(cnpj, "11.222.333/0001-99");
  assert.equal(cnpj.value, "11.222.333/0001-99");
  await click(panel.q(".fsc-profile button[type=submit]"));
  await waitFor(() => cnpj.getAttribute("aria-invalid") === "true");
  const hint = document.getElementById(cnpj.getAttribute("aria-describedby"));
  assert.equal(hint.textContent, "fiscal.profile.reasons.CNPJ_INVALID");
  const notice = panel.q(".fsc-profile .fsc-notice");
  assert.equal(notice.getAttribute("role"), "alert");
  assert.equal(notice.textContent, "fiscal.profile.invalid");
  // O servidor recebeu o CNPJ sem a mascara.
  assert.equal(panel.of("profile")[0][1].cnpj, "11222333000199");
  // Corrigir o campo apaga a marca dele.
  await input(cnpj, "11.222.333/0001-81");
  assert.equal(cnpj.getAttribute("aria-invalid"), null);
  await panel.cleanup();
});

test("taxa como item: os codigos dela aparecem no lugar e a recusa marca o codigo certo", async () => {
  const panel = await openPanel({
    profileError: new ApiError("x", 400, {
      code: "FISCAL_PROFILE_INVALID",
      fields: [
        {
          field: "nonProductLineCodes.SERVICE_FEE",
          reason: "LINE_CODES_INVALID",
          codeField: "cfop",
          codeReason: "CFOP_NOT_INTERNAL_SALE",
        },
      ],
    }),
  });
  assert.equal(
    panel.q(".fsc-line-codes"),
    null,
    "fora de 'como item' nao ha codigos",
  );
  await input(panel.field("fiscal.profile.lines.SERVICE_FEE"), "ITEM");
  assert.ok(panel.q(".fsc-line-codes"), "os codigos da taxa abrem no lugar");
  const cfop = panel.field("fiscal.fields.cfop");
  await input(cfop, "6102");
  await click(panel.q(".fsc-profile button[type=submit]"));
  await waitFor(() => cfop.getAttribute("aria-invalid") === "true");
  assert.deepEqual(panel.of("profile")[0][1], {
    serviceFeeMode: "ITEM",
    nonProductLineCodes: { SERVICE_FEE: { cfop: "6102" } },
  });
  assert.equal(
    document.getElementById(cfop.getAttribute("aria-describedby")).textContent,
    "fiscal.reasons.CFOP_NOT_INTERNAL_SALE",
  );
  // Corrigir o codigo da taxa apaga a marca dele, como nos outros campos.
  await input(cfop, "5102");
  assert.equal(cfop.getAttribute("aria-invalid"), null);
  assert.equal(
    document.getElementById(cfop.getAttribute("aria-describedby")).textContent,
    "fiscal.hints.cfop",
    "o motivo da recusa sai; volta a dica do campo",
  );
  await panel.cleanup();
});

test("outra gravacao chega com rascunho aberto: o digitado fica, o resto vem do servidor, e o rodape avisa", async () => {
  const panel = await openPanel();
  const street = panel.field("fiscal.profile.labels.addressStreet");
  await input(street, "Rua que eu digitei");
  // Outra pessoa salvou o nome; a tela rele (o react-query rele ao focar).
  panel.state.profile = {
    ...panel.state.profile,
    legalName: "Cantina Renomeada Ltda",
    updatedAt: "2026-10-16T14:00:00.000Z",
  };
  await act(async () => {
    await panel.client.invalidateQueries({ queryKey: ["fiscal", "profile"] });
  });
  await waitFor(
    () =>
      panel.field("fiscal.profile.labels.legalName").value ===
      "Cantina Renomeada Ltda",
    "a gravacao nova nao entrou",
  );
  assert.equal(
    street.value,
    "Rua que eu digitei",
    "o que a pessoa digitou nao some",
  );
  const notice = panel.q(".fsc-profile .fsc-notice");
  assert.equal(notice.textContent, "fiscal.profile.changedElsewhere");
  assert.equal(notice.getAttribute("role"), "status");
  // Salvar manda so o que ela mudou: o nome novo do servidor nao volta ao velho.
  await click(panel.q(".fsc-profile button[type=submit]"));
  await waitFor(() => panel.of("profile").length === 1);
  assert.deepEqual(panel.of("profile")[0][1], {
    addressStreet: "Rua que eu digitei",
  });
  await panel.cleanup();
});

test("outra gravacao sem nada digitado: o formulario mostra o novo, sem aviso", async () => {
  const panel = await openPanel();
  panel.state.profile = {
    ...panel.state.profile,
    legalName: "Cantina Renomeada Ltda",
    updatedAt: "2026-10-16T14:00:00.000Z",
  };
  await act(async () => {
    await panel.client.invalidateQueries({ queryKey: ["fiscal", "profile"] });
  });
  await waitFor(
    () =>
      panel.field("fiscal.profile.labels.legalName").value ===
      "Cantina Renomeada Ltda",
  );
  assert.equal(panel.q(".fsc-profile .fsc-notice"), null);
  await panel.cleanup();
});

/* ------------------------------- codigos ------------------------------- */

test("Confirmar grava os mesmos codigos (inclusive os que o regime esconde) e acende a linha", async () => {
  const panel = await openPanel();
  const row = panel.q(`tr[id$="-row-c1"]`);
  assert.equal(
    row.querySelector(".fsc-badge").textContent,
    "fiscal.codes.states.toConfirm",
  );
  assert.ok(row.textContent.includes("fiscal.codes.suggested"));
  await click(row.querySelector("button.fsc-btn.is-confirm"));
  await waitFor(() => panel.of("category").length === 1);
  const [[, categoryId, body, key]] = panel.of("category");
  assert.equal(categoryId, "c1");
  // O PUT e o conjunto inteiro: o cClassTrib que o Simples nao mostra vai junto.
  assert.deepEqual(body, { ...FULL_CODES, cClassTrib: "000001" });
  assert.match(key, /^fiscal\.category\./);
  await waitFor(
    () =>
      panel.q(`tr[id$="-row-c1"] .fsc-badge`)?.textContent ===
      "fiscal.codes.states.confirmed",
  );
  const confirmed = panel.q(`tr[id$="-row-c1"]`);
  assert.equal(
    confirmed.querySelector(".fsc-notice").textContent,
    "fiscal.codes.confirmed",
  );
  assert.equal(
    confirmed.querySelectorAll(".fsc-cell.is-confirmed").length,
    6,
    "toda coluna visivel acende",
  );
  await panel.cleanup();
});

test("a categoria editada no lugar manda o conjunto e acende so o que mudou", async () => {
  const panel = await openPanel();
  await click(
    panel.q(`tr[id$="-row-c2"] button[aria-label^="fiscal.codes.editAria"]`),
  );
  const editor = panel.q(`tr[id$="-row-c2"] form.fsc-editor`);
  assert.ok(editor, "a linha virou formulario no lugar");
  await input(panel.field("fiscal.fields.ncm"), "2202.10.00");
  await input(panel.field("fiscal.fields.csosn"), "102");
  await click(editor.querySelector("button[type=submit]"));
  await waitFor(() => panel.of("category").length === 1);
  const [[, categoryId, body]] = panel.of("category");
  assert.equal(categoryId, "c2");
  assert.deepEqual(body, {
    ncm: "2202.10.00",
    cfop: null,
    csosn: "102",
    cstIcms: null,
    cest: null,
    origin: null,
    unit: null,
    cClassTrib: null,
    cstIbsCbs: null,
  });
  await waitFor(() => !panel.q(`tr[id$="-row-c2"] form`));
  const lit = panel
    .all(`tr[id$="-row-c2"] .fsc-cell.is-confirmed`)
    .map((cell) => cell.dataset.label);
  assert.deepEqual(lit, ["fiscal.fields.ncm", "fiscal.fields.csosn"]);
  await panel.cleanup();
});

test("o codigo recusado fica marcado no campo e a linha continua aberta", async () => {
  const panel = await openPanel({
    categoryError: new ApiError("x", 400, {
      code: "FISCAL_CODES_INVALID",
      fields: [{ field: "ncm", reason: "NCM_FORMAT" }],
    }),
  });
  await click(
    panel.q(`tr[id$="-row-c2"] button[aria-label^="fiscal.codes.editAria"]`),
  );
  const ncm = panel.field("fiscal.fields.ncm");
  await input(ncm, "2202");
  await click(panel.q(`tr[id$="-row-c2"] button[type=submit]`));
  await waitFor(() => ncm.getAttribute("aria-invalid") === "true");
  assert.equal(
    document.getElementById(ncm.getAttribute("aria-describedby")).textContent,
    "fiscal.reasons.NCM_FORMAT",
  );
  assert.ok(panel.q(`tr[id$="-row-c2"] form`), "a edicao nao fecha na recusa");
  assert.equal(
    panel.q(`tr[id$="-row-c2"] .fsc-notice`).textContent,
    "fiscal.codes.invalid",
  );
  await panel.cleanup();
});

test("Confirmar depois de um timeout leva a mesma chave e a linha fechada nao abre", async () => {
  const panel = await openPanel({ categoryFailures: [TIMEOUT()] });
  await click(panel.q(`tr[id$="-row-c1"] button.fsc-btn.is-confirm`));
  await waitFor(
    () =>
      panel.q(`tr[id$="-row-c1"] .fsc-notice`)?.getAttribute("role") ===
      "alert",
    "o timeout nao apareceu na linha",
  );
  assert.equal(
    panel.q(`tr[id$="-row-c1"] form`),
    null,
    "falha sem campo recusado nao abre a linha",
  );
  await waitFor(
    () => !panel.q(`tr[id$="-row-c1"] button.fsc-btn.is-confirm`).disabled,
  );
  await click(panel.q(`tr[id$="-row-c1"] button.fsc-btn.is-confirm`));
  await waitFor(() => panel.of("category").length === 2);
  const [first, retry] = panel.of("category");
  assert.equal(retry[3], first[3]);
  await waitFor(
    () =>
      panel.q(`tr[id$="-row-c1"] .fsc-badge`)?.textContent ===
      "fiscal.codes.states.confirmed",
  );
  await panel.cleanup();
});

test("timeout e depois 'ainda gravando' (409 do kernel): a terceira tentativa leva a MESMA chave", async () => {
  const panel = await openPanel({ categoryFailures: [TIMEOUT(), PENDING()] });
  const confirm = () => panel.q(`tr[id$="-row-c1"] button.fsc-btn.is-confirm`);
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await waitFor(
      () => confirm() && !confirm().disabled,
      `o Confirmar nao voltou (${attempt})`,
    );
    await click(confirm());
    await waitFor(() => panel.of("category").length === attempt);
    if (attempt < 3) {
      await waitFor(
        () =>
          panel.q(`tr[id$="-row-c1"] .fsc-notice`)?.getAttribute("role") ===
          "alert",
        "a falha nao apareceu na linha",
      );
    }
  }
  const keys = panel.of("category").map((call) => call[3]);
  assert.equal(
    new Set(keys).size,
    1,
    `uma chave so para o gesto: ${keys.join(", ")}`,
  );
  await waitFor(
    () =>
      panel.q(`tr[id$="-row-c1"] .fsc-badge`)?.textContent ===
      "fiscal.codes.states.confirmed",
  );
  await panel.cleanup();
});

test("com um salvar no ar, os botoes das outras linhas esperam", async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const panel = await openPanel();
  const put = panel.api.putCategoryFiscalCodes;
  panel.api.putCategoryFiscalCodes = async (...args) => {
    await gate;
    return put(...args);
  };
  await click(panel.q(`tr[id$="-row-c1"] button.fsc-btn.is-confirm`));
  await waitFor(
    () => panel.q(`tr[id$="-row-c2"] .fsc-row__buttons button`).disabled,
  );
  await act(async () => {
    release();
    await gate;
  });
  await waitFor(
    () => !panel.q(`tr[id$="-row-c2"] .fsc-row__buttons button`).disabled,
  );
  await panel.cleanup();
});

test("uma linha em edicao por vez: as outras nao oferecem Editar nem Confirmar", async () => {
  const panel = await openPanel();
  const buttonsOf = (id) =>
    panel.all(`tr[id$="-row-${id}"] .fsc-row__buttons button`);
  assert.equal(
    buttonsOf("c1").length,
    2,
    "Confirmar e Editar antes de abrir uma linha",
  );
  await click(
    panel.q(`tr[id$="-row-c2"] button[aria-label^="fiscal.codes.editAria"]`),
  );
  await input(panel.field("fiscal.fields.ncm"), "2106.90.90");
  // Com c2 aberta, c1 nao tem como apagar o rascunho dela.
  assert.equal(buttonsOf("c1").length, 0);
  assert.equal(panel.field("fiscal.fields.ncm").value, "2106.90.90");
  // Cancelar devolve os botoes.
  const cancel = panel
    .all(`tr[id$="-row-c2"] form button`)
    .find((node) => node.textContent === "fiscal.codes.cancel");
  await click(cancel);
  assert.equal(buttonsOf("c1").length, 2);
  await panel.cleanup();
});

test("o produto sem codigo abre a categoria dele em edicao", async () => {
  const panel = await openPanel();
  await click(panel.q(".fsc-missing button.fsc-link"));
  const open = panel
    .all(".fsc-missing__list button")
    .find((node) => node.textContent.includes("category=Lanches"));
  await click(open);
  await waitFor(() => panel.q(`tr[id$="-row-c2"] form.fsc-editor`));
  assert.ok(panel.q(".fsc-slot.is-called .fsc-codes"));
  await panel.cleanup();
});

function readinessMissingBoth() {
  const readiness = baseReadiness();
  readiness.products = {
    ...readiness.products,
    missingCount: 2,
    missing: [
      ...readiness.products.missing,
      {
        productId: "p1",
        name: "Suco",
        categoryId: "c1",
        categoryName: "Bebidas",
        reason: "MISSING_FIELDS",
        missingFields: ["ncm"],
      },
    ],
  };
  return readiness;
}

async function openFromMissing(panel, category) {
  if (!panel.q(".fsc-missing__list"))
    await click(panel.q(".fsc-missing button.fsc-link"));
  const open = panel
    .all(".fsc-missing__list button")
    .find((node) => node.textContent.includes(`category=${category}`));
  assert.ok(open, `nao ha "Abrir" de ${category}`);
  await click(open);
  await flush();
}

test("Abrir outra categoria com um rascunho digitado: o rascunho fica e a tela diz por que", async () => {
  const panel = await openPanel({ readiness: readinessMissingBoth() });
  await click(
    panel.q(`tr[id$="-row-c2"] button[aria-label^="fiscal.codes.editAria"]`),
  );
  await input(panel.field("fiscal.fields.ncm"), "2106.90.90");
  await openFromMissing(panel, "Bebidas");
  assert.ok(
    panel.q(`tr[id$="-row-c2"] form.fsc-editor`),
    "a linha digitada continua aberta",
  );
  assert.equal(
    panel.q(`tr[id$="-row-c1"] form`),
    null,
    "a outra nao abriu por cima",
  );
  assert.equal(
    panel.field("fiscal.fields.ncm").value,
    "2106.90.90",
    "o NCM digitado continua la",
  );
  const notice = panel.q(`tr[id$="-row-c2"] .fsc-notice`);
  assert.equal(notice.textContent, "fiscal.codes.finishFirst");
  assert.equal(notice.getAttribute("role"), "status");

  // Cancelada a linha, o mesmo "Abrir" abre a outra.
  await click(
    panel
      .all(`tr[id$="-row-c2"] form button`)
      .find((node) => node.textContent === "fiscal.codes.cancel"),
  );
  await openFromMissing(panel, "Bebidas");
  await waitFor(
    () => panel.q(`tr[id$="-row-c1"] form.fsc-editor`),
    "Bebidas nao abriu",
  );
  await panel.cleanup();
});

test("Abrir outra categoria com a linha aberta e intocada: troca sem perguntar", async () => {
  const panel = await openPanel({ readiness: readinessMissingBoth() });
  await click(
    panel.q(`tr[id$="-row-c2"] button[aria-label^="fiscal.codes.editAria"]`),
  );
  await openFromMissing(panel, "Bebidas");
  await waitFor(
    () => panel.q(`tr[id$="-row-c1"] form.fsc-editor`),
    "Bebidas nao abriu",
  );
  assert.equal(panel.q(`tr[id$="-row-c2"] form`), null);
  await panel.cleanup();
});

function gated(panel, name) {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const original = panel.api[name];
  panel.api[name] = async (...args) => {
    await gate;
    return original(...args);
  };
  return async () => {
    await act(async () => {
      release();
      await gate;
    });
  };
}

test("Abrir a mesma categoria que esta salvando: leva ate ela, sem 'salve antes de abrir outra'", async () => {
  const panel = await openPanel({ readiness: readinessMissingBoth() });
  const release = gated(panel, "putCategoryFiscalCodes");
  await click(
    panel.q(`tr[id$="-row-c2"] button[aria-label^="fiscal.codes.editAria"]`),
  );
  await input(panel.field("fiscal.fields.ncm"), "2106.90.90");
  await click(panel.q(`tr[id$="-row-c2"] button[type=submit]`));
  await openFromMissing(panel, "Lanches");
  assert.ok(
    panel.q(`tr[id$="-row-c2"] form.fsc-editor`),
    "a linha continua aberta",
  );
  assert.equal(
    panel
      .all(".fsc-codes .fsc-notice")
      .some((node) => node.textContent === "fiscal.codes.finishFirst"),
    false,
    "nenhuma outra foi pedida",
  );
  await release();
  await waitFor(
    () =>
      panel.q(`tr[id$="-row-c2"] .fsc-notice`)?.textContent ===
      "fiscal.codes.saved",
  );
  await panel.cleanup();
});

test("Abrir com a confirmacao de outra linha no ar: a pedida abre quando a resposta chega", async () => {
  const panel = await openPanel({ readiness: readinessMissingBoth() });
  const release = gated(panel, "putCategoryFiscalCodes");
  await click(panel.q(`tr[id$="-row-c1"] button.fsc-btn.is-confirm`));
  await waitFor(
    () => panel.q(`tr[id$="-row-c2"] .fsc-row__buttons button`)?.disabled,
    "o salvar nao ficou no ar",
  );
  await openFromMissing(panel, "Lanches");
  // No ar, nada abre por cima e nenhum aviso de rascunho aparece.
  assert.equal(panel.q("form.fsc-editor"), null);
  assert.equal(
    panel
      .all(".fsc-codes .fsc-notice")
      .some((node) => node.textContent === "fiscal.codes.finishFirst"),
    false,
  );
  await release();
  // O clique nao se perdeu: Lanches abre, com o foco num campo dela.
  await waitFor(
    () => panel.q(`tr[id$="-row-c2"] form.fsc-editor`),
    "Lanches nao abriu depois da resposta",
  );
  await waitFor(
    () => panel.q(`tr[id$="-row-c2"] form`).contains(document.activeElement),
    "o foco nao foi para a linha aberta",
  );
  // E a confirmacao de Bebidas continua a vista na linha dela.
  assert.equal(
    panel.q(`tr[id$="-row-c1"] .fsc-badge`).textContent,
    "fiscal.codes.states.confirmed",
  );
  await panel.cleanup();
});

test("a categoria aberta sumiu da lista relida: a edicao fecha e as outras linhas voltam a ter botoes", async () => {
  const panel = await openPanel();
  const buttonsOf = (id) =>
    panel.all(`tr[id$="-row-${id}"] .fsc-row__buttons button`);
  await click(
    panel.q(`tr[id$="-row-c2"] button[aria-label^="fiscal.codes.editAria"]`),
  );
  assert.equal(buttonsOf("c1").length, 0);
  // Apagada no cardapio por outra aba; a lista rele (foco na janela).
  panel.state.codes.categories = panel.state.codes.categories.filter(
    (row) => row.categoryId !== "c2",
  );
  await act(async () => {
    await panel.client.invalidateQueries({ queryKey: ["fiscal", "codes"] });
  });
  await waitFor(
    () => !panel.q(`tr[id$="-row-c2"]`),
    "a linha apagada nao saiu",
  );
  await waitFor(
    () => buttonsOf("c1").length === 2,
    "Bebidas ficou sem Editar/Confirmar",
  );
  await panel.cleanup();
});

test("salvar uma categoria que nao existe mais (404): a lista rele e a edicao fecha", async () => {
  const panel = await openPanel();
  panel.api.putCategoryFiscalCodes = async (_token, categoryId, body, key) => {
    panel.calls.push(["category", categoryId, body, key]);
    // Outra aba apagou a categoria antes deste salvar chegar.
    panel.state.codes.categories = panel.state.codes.categories.filter(
      (row) => row.categoryId !== "c2",
    );
    throw new ApiError("x", 404, {
      code: "FISCAL_CATEGORY_NOT_FOUND",
      message: "Categoria nao encontrada.",
    });
  };
  const buttonsOf = (id) =>
    panel.all(`tr[id$="-row-${id}"] .fsc-row__buttons button`);
  await click(
    panel.q(`tr[id$="-row-c2"] button[aria-label^="fiscal.codes.editAria"]`),
  );
  await input(panel.field("fiscal.fields.ncm"), "2106.90.90");
  await click(panel.q(`tr[id$="-row-c2"] button[type=submit]`));
  // Sem a releitura pedida pela recusa, nada mais rele a lista neste teste.
  await waitFor(
    () => !panel.q(`tr[id$="-row-c2"]`),
    "a recusa nao releu a lista",
  );
  await waitFor(
    () => buttonsOf("c1").length === 2,
    "a tela ficou presa numa edicao sem linha",
  );
  await panel.cleanup();
});

test("so o que falta com uma linha confirmada aberta: o formulario e o Cancelar continuam na tela", async () => {
  const codes = baseCodes();
  codes.categories[0] = {
    ...codes.categories[0],
    toConfirm: false,
    source: "MANUAL",
  };
  const panel = await openPanel({ codes });
  await click(
    panel.q(`tr[id$="-row-c1"] button[aria-label^="fiscal.codes.editAria"]`),
  );
  await click(panel.all(".fsc-segment.is-filter button")[1]);
  assert.ok(
    panel.q(`tr[id$="-row-c1"] form.fsc-editor`),
    "a linha em edicao nao some com o filtro",
  );
  await click(
    panel
      .all(`tr[id$="-row-c1"] form button`)
      .find((node) => node.textContent === "fiscal.codes.cancel"),
  );
  // Fechada, a linha confirmada sai do filtro.
  assert.deepEqual(
    panel
      .all(".fsc-table tbody tr .fsc-row__name strong")
      .map((node) => node.textContent),
    ["Lanches"],
  );
  await panel.cleanup();
});

test("Confirmar no filtro do que falta: a linha fica ate o lampejo acabar, com o Confirmado a vista", async () => {
  const panel = await openPanel();
  await click(panel.all(".fsc-segment.is-filter button")[1]);
  await click(panel.q(`tr[id$="-row-c1"] button.fsc-btn.is-confirm`));
  await waitFor(
    () =>
      panel.q(`tr[id$="-row-c1"] .fsc-badge`)?.textContent ===
      "fiscal.codes.states.confirmed",
    "a confirmacao nao ficou a vista",
  );
  assert.equal(
    panel.q(`tr[id$="-row-c1"] .fsc-notice`).textContent,
    "fiscal.codes.confirmed",
  );
  assert.ok(
    panel.all(`tr[id$="-row-c1"] .fsc-cell.is-confirmed`).length > 0,
    "o lampejo acontece no lugar",
  );
  await until(
    () => !panel.q(`tr[id$="-row-c1"]`),
    "a linha confirmada nao saiu depois do lampejo",
  );
  assert.deepEqual(
    panel
      .all(".fsc-table tbody tr .fsc-row__name strong")
      .map((node) => node.textContent),
    ["Lanches"],
  );
  await panel.cleanup();
});

test("so o que falta: o filtro deixa as categorias pendentes", async () => {
  const codes = baseCodes();
  codes.categories[0] = {
    ...codes.categories[0],
    toConfirm: false,
    source: "MANUAL",
  };
  const panel = await openPanel({ codes });
  assert.equal(panel.all(".fsc-table tbody tr").length, 2);
  const pending = panel.all(".fsc-segment.is-filter button")[1];
  await click(pending);
  assert.equal(pending.getAttribute("aria-pressed"), "true");
  assert.deepEqual(
    panel
      .all(".fsc-table tbody tr .fsc-row__name strong")
      .map((node) => node.textContent),
    ["Lanches"],
  );
  await panel.cleanup();
});

/* --------------------------------- CSV --------------------------------- */

const BAD_CSV =
  "TIPO;CATEGORIA;NCM\r\nCATEGORIA;Bebidas;123\r\nCATEGORIA;Lanches;21069090\r\n";
const GOOD_CSV = "TIPO;CATEGORIA;NCM\r\nCATEGORIA;Lanches;21069090\r\n";

function previewFor(csv) {
  const bad = csv === BAD_CSV;
  return {
    sha256: bad ? "a".repeat(64) : "b".repeat(64),
    applied: false,
    delimiter: ";",
    columns: ["TIPO", "CATEGORIA", "NCM"],
    ignoredColumns: [],
    rowCount: bad ? 2 : 1,
    errorCount: bad ? 1 : 0,
    firstErrorLine: bad ? 2 : null,
    errors: bad
      ? [
          {
            line: 2,
            code: "CSV_FIELD_INVALID",
            column: "NCM",
            field: "ncm",
            reason: "NCM_FORMAT",
          },
        ]
      : [],
    importable: !bad,
    summary: {
      categories: { CREATE: 1, UPDATE: 0, CLEAR: 0, UNCHANGED: 0 },
      products: { CREATE: 0, UPDATE: 0, CLEAR: 0, UNCHANGED: 0 },
    },
    items: [
      {
        line: bad ? 3 : 2,
        kind: "CATEGORY",
        id: "c2",
        name: "Lanches",
        action: "CREATE",
        changedFields: ["ncm"],
      },
    ],
    itemsTruncated: false,
  };
}

async function choose(panel, name, text) {
  const file = new window.File([text], name, { type: "text/csv" });
  const target = panel.q(".fsc-import input[type=file]");
  Object.defineProperty(target, "files", { configurable: true, value: [file] });
  await act(async () => {
    target.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
}

test("a previa mostra cada linha do arquivo, com o erro na propria linha, e trava a gravacao", async () => {
  const panel = await openPanel({ preview: previewFor });
  await choose(panel, "contador.csv", BAD_CSV);
  await waitFor(() => panel.q(".fsc-csv-lines"), "a previa nao montou");
  assert.deepEqual(
    panel.of("preview"),
    [["preview", BAD_CSV]],
    "o texto vai como esta, sem normalizar",
  );
  const lines = panel.all(".fsc-csv-line");
  assert.deepEqual(
    lines.map((line) => [
      line.querySelector(".fsc-csv-line__no").textContent,
      line.className,
    ]),
    [
      ["fiscal.import.line line=2", "fsc-csv-line is-error"],
      ["fiscal.import.line line=3", "fsc-csv-line is-create"],
    ],
  );
  assert.equal(
    lines[0].querySelector(".fsc-csv-line__issue").textContent,
    "fiscal.import.issues.CSV_FIELD_INVALID column=NCM reason=fiscal.reasons.NCM_FORMAT",
  );
  const apply = panel.all(".fsc-import .fsc-form__foot button")[0];
  assert.equal(apply.disabled, true);
  const notice = panel.q(".fsc-import .fsc-notice");
  assert.equal(notice.textContent, "fiscal.import.blocked");
  assert.equal(notice.getAttribute("role"), "alert");
  await panel.cleanup();
});

test("o arquivo limpo grava com o hash da previa e a chave do gesto", async () => {
  const panel = await openPanel({ preview: previewFor });
  await choose(panel, "contador.csv", GOOD_CSV);
  await waitFor(() => panel.q(".fsc-csv-lines"));
  const tally = panel
    .all(".fsc-tally__item")
    .map((item) => [
      item.querySelector("dt").textContent,
      item.querySelector(".ros-roll-sr").textContent,
    ]);
  assert.deepEqual(tally, [
    ["fiscal.import.totals.create", "1"],
    ["fiscal.import.totals.update", "0"],
    ["fiscal.import.totals.clear", "0"],
    ["fiscal.import.totals.unchanged", "0"],
    ["fiscal.import.totals.errors", "0"],
  ]);
  const apply = panel.all(".fsc-import .fsc-form__foot button")[0];
  assert.equal(apply.textContent, "fiscal.import.apply count=1");
  await click(apply);
  await waitFor(
    () =>
      panel.q(".fsc-import .fsc-notice")?.textContent ===
      "fiscal.import.applied",
  );
  const [[, csv, sha256, key]] = panel.of("import");
  assert.equal(csv, GOOD_CSV);
  assert.equal(sha256, "b".repeat(64));
  assert.match(key, /^fiscal\.import\./);
  assert.equal(
    panel.all(".fsc-import .fsc-form__foot button")[0].disabled,
    true,
    "gravado nao grava de novo",
  );
  await panel.cleanup();
});

test("timeout ao gravar a planilha: a retentativa leva a mesma chave", async () => {
  const panel = await openPanel({
    preview: previewFor,
    importFailures: [TIMEOUT()],
  });
  await choose(panel, "contador.csv", GOOD_CSV);
  await waitFor(() => panel.q(".fsc-csv-lines"));
  await click(panel.all(".fsc-import .fsc-form__foot button")[0]);
  await waitFor(
    () => panel.q(".fsc-import .fsc-notice")?.getAttribute("role") === "alert",
    "o timeout nao apareceu",
  );
  await click(panel.all(".fsc-import .fsc-form__foot button")[0]);
  await waitFor(
    () =>
      panel.q(".fsc-import .fsc-notice")?.textContent ===
      "fiscal.import.applied",
  );
  const [first, retry] = panel.of("import");
  assert.equal(retry[2], first[2], "o mesmo hash");
  assert.equal(retry[3], first[3], "a mesma chave");
  await panel.cleanup();
});

test("planilha: timeout e depois 'ainda gravando' levam a MESMA chave; nada importa duas vezes", async () => {
  const panel = await openPanel({
    preview: previewFor,
    importFailures: [TIMEOUT(), PENDING()],
  });
  await choose(panel, "contador.csv", GOOD_CSV);
  await waitFor(() => panel.q(".fsc-csv-lines"));
  const apply = () => panel.all(".fsc-import .fsc-form__foot button")[0];
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await waitFor(
      () => !apply().disabled && apply().dataset.state !== "loading",
      `gravar nao voltou (${attempt})`,
    );
    await click(apply());
    await waitFor(() => panel.of("import").length === attempt);
    if (attempt < 3) {
      await waitFor(
        () =>
          panel.q(".fsc-import .fsc-notice")?.getAttribute("role") === "alert",
      );
    }
  }
  await waitFor(
    () =>
      panel.q(".fsc-import .fsc-notice")?.textContent ===
      "fiscal.import.applied",
  );
  const keys = panel.of("import").map((call) => call[3]);
  assert.equal(new Set(keys).size, 1, `uma chave so: ${keys.join(", ")}`);
  await panel.cleanup();
});

const OTHER_CSV = "TIPO;CATEGORIA;NCM\r\nCATEGORIA;Bebidas;22021000\r\n";

function previewWithOther(csv) {
  if (csv !== OTHER_CSV) return previewFor(csv);
  return {
    ...previewFor(GOOD_CSV),
    sha256: "c".repeat(64),
    items: [
      {
        line: 2,
        kind: "CATEGORY",
        id: "c1",
        name: "Bebidas",
        action: "UPDATE",
        changedFields: ["ncm"],
      },
    ],
    summary: {
      categories: { CREATE: 0, UPDATE: 1, CLEAR: 0, UNCHANGED: 0 },
      products: { CREATE: 0, UPDATE: 0, CLEAR: 0, UNCHANGED: 0 },
    },
  };
}

test("gravando a planilha A, trocar ou descartar espera; e a resposta de A nunca pinta o arquivo B", async () => {
  const panel = await openPanel({ preview: previewWithOther });
  const release = gated(panel, "importFiscalCodes");
  await choose(panel, "a.csv", GOOD_CSV);
  await waitFor(() => panel.q(".fsc-csv-lines"));
  await click(panel.all(".fsc-import .fsc-form__foot button")[0]);
  await waitFor(
    () => panel.all(".fsc-import .fsc-form__foot button")[1].disabled,
    "a gravacao nao ficou no ar",
  );

  // Com a gravacao no ar, "Escolher outro" e "Descartar" esperam.
  const [, chooseAgain] = panel.all(".fsc-import__actions button");
  assert.equal(chooseAgain.textContent, "fiscal.import.chooseAgain");
  assert.equal(chooseAgain.disabled, true);

  // Mesmo que um arquivo chegue ao campo (o seletor do sistema), a previa
  // de B volta antes da gravacao de A...
  await choose(panel, "b.csv", OTHER_CSV);
  await waitFor(
    () =>
      panel.q(".fsc-preview__file strong")?.textContent === "b.csv" &&
      panel.q(".fsc-csv-line strong")?.textContent === "Bebidas",
    "a previa de B nao montou",
  );
  // ...e a resposta atrasada de A nao vira "Gravado" ao lado do nome de B.
  await release();
  await waitFor(() => panel.of("import").length === 1);
  await flush();
  await flush();
  assert.equal(panel.q(".fsc-preview__file strong").textContent, "b.csv");
  assert.deepEqual(
    panel.all(".fsc-csv-line strong").map((node) => node.textContent),
    ["Bebidas"],
    "a previa de B continua",
  );
  assert.notEqual(
    panel.q(".fsc-import .fsc-notice")?.textContent,
    "fiscal.import.applied",
  );
  const apply = panel.all(".fsc-import .fsc-form__foot button")[0];
  await waitFor(() => !apply.disabled, "B ainda nao foi gravado e pode ser");
  assert.equal(apply.textContent, "fiscal.import.apply count=1");

  // Gravar B leva o hash de B.
  await click(apply);
  await waitFor(
    () =>
      panel.q(".fsc-import .fsc-notice")?.textContent ===
      "fiscal.import.applied",
  );
  assert.deepEqual(
    panel.of("import").map(([, , sha256]) => sha256),
    ["b".repeat(64), "c".repeat(64)],
  );
  await panel.cleanup();
});

test("a planilha salva pelo Excel em Windows-1252 chega ao servidor com o acento", async () => {
  const panel = await openPanel({ preview: previewFor });
  // A linha "CATEGORIA;Pao;21069090", com o a-til em Windows-1252 (0xE3).
  const ascii = (text) => [...text].map((char) => char.charCodeAt(0));
  const bytes = new Uint8Array([
    ...ascii("TIPO;CATEGORIA;NCM\r\nCATEGORIA;P"),
    0xe3,
    ...ascii("o;21069090\r\n"),
  ]);
  await choose(panel, "contador.csv", bytes);
  await waitFor(
    () => panel.of("preview").length === 1,
    "a previa nao foi pedida",
  );
  const [[, text]] = panel.of("preview");
  assert.equal(text, "TIPO;CATEGORIA;NCM\r\nCATEGORIA;Pão;21069090\r\n");
  assert.equal(text.includes("�"), false, "nenhum caractere de substituicao");
  await panel.cleanup();
});

test("arquivo acima do teto nem sai do aparelho", async () => {
  const panel = await openPanel({ preview: previewFor });
  await choose(panel, "grande.csv", "x".repeat(512 * 1024 + 1));
  await waitFor(() => panel.q(".fsc-import .fsc-notice"));
  assert.equal(
    panel.q(".fsc-import .fsc-notice").textContent,
    "fiscal.import.issues.CSV_TOO_LARGE",
  );
  assert.equal(panel.of("preview").length, 0);
  await panel.cleanup();
});

/* ------------------------------- quem so ve ------------------------------- */

test("quem so ve configuracoes nao encontra controle de gravacao", async () => {
  const panel = await openPanel({ canManage: false });
  assert.equal(panel.q(".fsc-profile button[type=submit]"), null);
  assert.equal(
    panel.q(".fsc-codes button[aria-label^='fiscal.codes.editAria']"),
    null,
  );
  assert.equal(panel.q(".fsc-codes button.is-confirm"), null);
  assert.equal(panel.q(".fsc-import input[type=file]"), null);
  assert.equal(panel.field("fiscal.profile.labels.legalName").readOnly, true);
  assert.ok(
    panel.q(".fsc-profile").textContent.includes("fiscal.panel.readOnly"),
  );
  // O modelo continua: o contador pode receber a planilha de quem so ve.
  assert.ok(
    panel
      .q(".fsc-import button")
      .textContent.includes("fiscal.import.template"),
  );
  await panel.cleanup();
});

/* ------------------------------ idiomas ------------------------------ */

async function translator(locale) {
  const i18n = i18next.createInstance();
  await i18n.init({
    lng: locale,
    resources: {
      [locale]: {
        translation: await loadCatalogWithParts(locale, ["settings", "fiscal"]),
      },
    },
    interpolation: { escapeValue: false },
  });
  return i18n.t.bind(i18n);
}

for (const locale of ["pt-BR", "en-US"]) {
  test(`${locale}: vigencia fiscal aparece antes da virada sem virar pendencia do restaurante`, async () => {
    const t = await translator(locale);
    const panel = await openPanel({
      t,
      readiness: baseReadiness({
        state: "READY_TO_ENABLE",
        cadastroComplete: true,
        blockers: [],
        taxRules: {
          version: "nfce-rtc-2026-v1",
          supportedThrough: "2026-12-31",
          changesFrom: "2027-01-01",
          emissionDate: "2026-10-21",
          status: "UPDATE_DUE",
          owner: "MAWALL",
        },
      }),
    });
    const notice = panel.q("[data-fiscal-rules-update]");
    assert.ok(notice);
    assert.match(notice.textContent, /2026-12-31/);
    assert.match(notice.textContent, /2027-01-01/);
    assert.match(notice.textContent, /MaWall/);
    assert.equal(notice.querySelector("button"), null);
    assert.equal(
      panel.q("[data-fiscal-state]").getAttribute("data-fiscal-state"),
      "READY_TO_ENABLE",
    );
    assert.equal(/\bfiscal\.[a-z]+\.[A-Za-z]/.test(notice.textContent), false);
    await panel.cleanup();
  });

  test(`${locale}: periodo bloqueado separa publicacao oficial de trabalho MaWall sem acao de cadastro`, async () => {
    const t = await translator(locale);
    const panel = await openPanel({
      t,
      readiness: baseReadiness({
        state: "NOT_ENABLED",
        cadastroComplete: true,
        blockers: [
          { code: "CBS_REFERENCE_RATE_PENDING", owner: "REGULATOR" },
          { code: "RTC_2027_CALCULATION_PENDING", owner: "MAWALL" },
        ],
        taxRules: {
          version: "nfce-rtc-periods-20261023-v2",
          supportedThrough: "2026-12-31",
          changesFrom: "2027-01-01",
          emissionDate: "2027-01-01",
          status: "BLOCKED",
          owner: "MAWALL",
          periodId: "RTC_2027_2028",
          rates: { ibsUf: "0.0500", ibsMun: "0.0500", cbs: null },
          contributions: "ENDED_2027",
          totalComposition: "RTC_INCLUDED_IN_PRODUCT",
        },
      }),
    });
    assert.equal(panel.q("[data-fiscal-rules-update]"), null);
    const blocker = panel
      .all(".fsc-todo__item.is-static")
      .find((node) =>
        node.textContent.includes(
          t("fiscal.blockers.RTC_2027_CALCULATION_PENDING.title"),
        ),
      );
    assert.ok(blocker);
    assert.equal(blocker.querySelector("button"), null);
    assert.equal(/\bfiscal\.[a-z]+\.[A-Za-z]/.test(blocker.textContent), false);
    const regulatory = panel.q("[data-fiscal-regulatory-pending]");
    assert.ok(regulatory);
    assert.ok(
      regulatory.textContent.includes(
        t("fiscal.blockers.CBS_REFERENCE_RATE_PENDING.title"),
      ),
    );
    assert.ok(
      regulatory.textContent.includes(t("fiscal.blockers.regulatorTitle")),
    );
    assert.equal(regulatory.querySelector("button"), null);
    assert.equal(
      /\bfiscal\.[a-z]+\.[A-Za-z]/.test(regulatory.textContent),
      false,
    );
    assert.equal(
      panel.q("[data-fiscal-state]").getAttribute("data-fiscal-state"),
      "NOT_ENABLED",
    );
    await panel.cleanup();
  });

  test(`${locale}: contrato anterior de vigencia continua legivel durante atualizacao`, async () => {
    const t = await translator(locale);
    const panel = await openPanel({
      t,
      readiness: baseReadiness({
        state: "NOT_ENABLED",
        blockers: [{ code: "TAX_RULES_YEAR_UNSUPPORTED", owner: "MAWALL" }],
        taxRules: {
          version: "nfce-rtc-2026-v1",
          supportedThrough: "2026-12-31",
          changesFrom: "2027-01-01",
          emissionDate: "2027-01-01",
          status: "UNSUPPORTED",
          owner: "MAWALL",
        },
      }),
    });
    assert.ok(
      panel.element.textContent.includes(
        t("fiscal.blockers.TAX_RULES_YEAR_UNSUPPORTED.title"),
      ),
    );
    assert.equal(panel.q("[data-fiscal-rules-update]"), null);
    await panel.cleanup();
  });

  test(`${locale}: nenhuma chave crua na aba, com o que falta, a tabela e a previa`, async () => {
    const t = await translator(locale);
    const panel = await openPanel({ t, preview: previewFor });
    await click(panel.q(".fsc-missing button.fsc-link"));
    await click(panel.q(`tr[id$="-row-c2"] .fsc-row__buttons button`));
    await choose(panel, "contador.csv", BAD_CSV);
    await waitFor(() => panel.q(".fsc-csv-lines"));
    const text = panel.element.textContent;
    assert.equal(
      /\bfiscal\.[a-z]+\.[A-Za-z]/.test(text),
      false,
      `chave crua: ${text.match(/\bfiscal\.[\w.]+/)?.[0]}`,
    );
    const labels = panel
      .all("[aria-label]")
      .map((node) => node.getAttribute("aria-label"));
    assert.equal(
      labels.some((label) => label.startsWith("fiscal.")),
      false,
    );
    await panel.cleanup();
  });
}

test("o certificado que falta leva ao quadro Ligar a nota fiscal, e o ligar so acende pronto", async () => {
  const panel = await openPanel();
  const items = panel.all("button.fsc-todo__item");
  const certificate = items.find((item) =>
    item.textContent.includes("CERTIFICATE_MISSING"),
  );
  assert.ok(certificate, "o certificado e acionavel");
  await click(certificate);
  const activation = panel.q(".fsc-activation");
  assert.ok(activation, "o quadro de ligar a nota existe");
  assert.equal(
    document.activeElement,
    activation.querySelector('input[type="file"]'),
    "o foco vai para o campo de certificado na etapa 2",
  );
  // Sem certificado e senha nada sai para a Focus; nao pronta, o ligar apaga.
  const submit = activation.querySelector('button[type="submit"]');
  assert.equal(submit.disabled, true);
  await click(panel.all(".fsc-setup-nav button")[2]);
  assert.equal(panel.q('[data-fiscal-step="activate"]').hidden, false);
  const enable = panel
    .all(".fsc-activation__switch button")
    .find((button) => button.textContent.includes("fiscal.activation.enable"));
  assert.equal(enable.disabled, true);
  assert.ok(
    panel
      .q('[data-fiscal-step="activate"]')
      .textContent.includes("fiscal.activation.notReady"),
  );
  await panel.cleanup();
});

test("abrir um emitente inexistente com os defaults do servidor nao cria rascunho nem grava", async (context) => {
  const dirty = [];
  const empty = Object.fromEntries(
    [
      "cnpj",
      "stateRegistration",
      "taxRegime",
      "legalName",
      "tradeName",
      "addressStreet",
      "addressNumber",
      "addressComplement",
      "addressDistrict",
      "addressPostalCode",
      "cityIbgeCode",
      "cityName",
      "state",
    ].map((field) => [field, null]),
  );
  const panel = await openPanel({
    profile: baseProfile({ ...empty, exists: false, updatedAt: null }),
    onLocalDraftChange: (value) => dirty.push(value),
  });
  context.after(() => panel.cleanup());
  await flush();
  assert.equal(dirty.at(-1), false);
  assert.equal(dirty.includes(true), false);
  assert.equal(
    panel.q('.fsc-activation input[type="password"]'),
    null,
    "an unopened hidden certificate step cannot receive saved login autofill",
  );
  for (const step of panel.all(".fsc-setup-nav button")) await click(step);
  assert.equal(
    panel.q('.fsc-activation input[type="password"]').autocomplete,
    "new-password",
  );
  assert.equal(dirty.includes(true), false);
  assert.equal(panel.of("profile").length, 0);
  assert.equal(panel.of("register").length, 0);
});

test("workspace fiscal apresenta estado real, separa responsaveis e leva a proxima pendencia sem gravar", async (context) => {
  const panel = await openPanel();
  context.after(() => panel.cleanup());
  const overview = panel.q(".fsc-workspace-overview");
  assert.ok(overview.textContent.includes("fiscal.state.NOT_ENABLED.title"));
  assert.ok(
    overview.textContent.includes("fiscal.state.environment.HOMOLOGACAO"),
  );
  assert.deepEqual(
    panel.all(".fsc-workspace-metrics dd").map((node) => node.textContent),
    ["fiscal.counters.of covered=3 total=4", "4", "1"],
  );
  assert.ok(
    panel
      .q(".fsc-workspace-server")
      .textContent.includes("GLOBAL_CEILING_CLOSED"),
  );
  assert.ok(
    panel
      .q(".fsc-workspace-next strong")
      .textContent.includes("PROFILE_INCOMPLETE"),
  );
  await click(panel.all(".fsc-setup-nav button")[1]);
  await click(panel.q(".fsc-workspace-next button"));
  assert.equal(panel.q('[data-fiscal-step="company"]').hidden, false);
  assert.equal(document.activeElement, panel.q(".fsc-profile h3"));
  assert.equal(panel.of("profile").length, 0);
  assert.equal(panel.of("register").length, 0);
  assert.ok(
    panel
      .q(".fsc-workspace-documents-empty")
      .textContent.includes("fiscal.workspace.documentsPending"),
  );
});

test("proxima acao prioriza bloqueios atuais mesmo quando ha notas historicas", async (context) => {
  const fiscal = baseReadiness({
    blockers: [{ code: "GLOBAL_CEILING_CLOSED", owner: "MAWALL" }],
  });
  fiscal.profile.issuanceEnabledAt = "2026-10-01T12:00:00Z";
  const panel = await openPanel({ readiness: fiscal });
  context.after(() => panel.cleanup());
  assert.ok(panel.q(".fsc-workspace-documents .fsc-documents"));
  assert.ok(
    panel
      .q(".fsc-workspace-next button")
      .textContent.includes("fiscal.workspace.review"),
  );
  await click(panel.q(".fsc-workspace-next button"));
  assert.equal(panel.q('[data-fiscal-step="activate"]').hidden, false);
  assert.equal(document.activeElement, panel.q(".fsc-workspace-setup"));
  assert.equal(panel.of("profile").length, 0);
  assert.equal(panel.of("register").length, 0);
});

test("cadastro pronto oferece revisao e teste sem afirmar que a emissao esta ligada", async (context) => {
  const panel = await openPanel({
    readiness: baseReadiness({ state: "READY_TO_ENABLE", blockers: [] }),
  });
  context.after(() => panel.cleanup());
  assert.ok(
    panel
      .q(".fsc-workspace-next button")
      .textContent.includes("fiscal.workspace.reviewAndTest"),
  );
  assert.ok(
    panel
      .q(".fsc-workspace-environment")
      .textContent.includes("fiscal.workspace.testEnvironment"),
  );
  for (const button of panel.all(".fsc-setup-nav button")) {
    assert.ok(document.getElementById(button.getAttribute("aria-controls")));
  }
  await click(panel.q(".fsc-workspace-next button"));
  assert.equal(panel.q('[data-fiscal-step="activate"]').hidden, false);
  assert.equal(panel.of("register").length, 0);
});

test("emissao ligada sem bloqueios leva aos documentos sem mudar a configuracao", async (context) => {
  const panel = await openPanel({
    readiness: baseReadiness({ state: "ENABLED", blockers: [] }),
  });
  context.after(() => panel.cleanup());
  await click(panel.q(".fsc-workspace-next button"));
  assert.equal(document.activeElement, panel.q(".fsc-workspace-documents"));
  assert.ok(panel.q(".fsc-workspace-environment"));
  assert.equal(panel.of("profile").length, 0);
  assert.equal(panel.of("register").length, 0);
});

test("cadastro em tres etapas preserva o rascunho e leva ao portal oficial do CSC", async (context) => {
  const panel = await openPanel();
  context.after(() => panel.cleanup());
  assert.equal(panel.q('[data-fiscal-step="company"]').hidden, false);
  assert.equal(panel.q('[data-fiscal-step="credentials"]').hidden, true);
  assert.equal(panel.q(".fsc-accountant").open, false);
  assert.equal(panel.q(".fsc-profile-advanced").open, false);
  assert.ok(
    panel.q(".fsc-profile-advanced summary").textContent.includes("series=1"),
  );
  await input(panel.field("fiscal.profile.labels.legalName"), "Nome revisado");
  await click(panel.all(".fsc-setup-nav button")[1]);
  assert.equal(panel.q('[data-fiscal-step="company"]').hidden, true);
  assert.equal(panel.q('[data-fiscal-step="credentials"]').hidden, false);
  assert.equal(
    panel.q(".fsc-csc-help a").href,
    "https://portal.fazenda.sp.gov.br/servicos/nfce/",
  );
  assert.equal(panel.element.textContent.includes("FOCUS_NFE_TOKEN"), false);
  await click(panel.all(".fsc-setup-nav button")[0]);
  assert.equal(
    panel.field("fiscal.profile.labels.legalName").value,
    "Nome revisado",
  );
  assert.equal(panel.of("profile").length, 0);
});

test("filial ainda nao cadastrada leva da pendencia ao certificado na etapa 2", async (context) => {
  const panel = await openPanel();
  context.after(() => panel.cleanup());
  await click(panel.all(".fsc-setup-nav button")[2]);
  const registration = panel
    .all("button.fsc-todo__item")
    .find((node) => node.textContent.includes("PROVIDER_COMPANY_MISSING"));
  assert.ok(registration);
  await click(registration);
  assert.equal(panel.q('[data-fiscal-step="credentials"]').hidden, false);
  assert.equal(panel.q('[data-fiscal-step="activate"]').hidden, true);
  assert.equal(
    document.activeElement,
    panel.q('.fsc-activation input[type="file"]'),
  );
});

test("buscar CNPJ preenche campos vazios sem apagar edicao e sem gravar automaticamente", async (context) => {
  const panel = await openPanel({
    companyLookup: async (cnpj) => ({
      cnpj,
      legalName: "Nome da Receita",
      tradeName: "Cantina",
      addressPostalCode: "01001000",
      addressStreet: "Praca da Se",
      addressNumber: "99",
      addressDistrict: "Se",
      cityName: "Sao Paulo",
      cityIbgeCode: "3550308",
      state: "SP",
      stateRegistration: null,
    }),
  });
  context.after(() => panel.cleanup());
  await input(
    panel.field("fiscal.profile.labels.legalName"),
    "Nome que editei",
  );
  const search = panel.all(".fsc-company-lookup button")[0];
  await click(search);
  await waitFor(
    () =>
      panel.field("fiscal.profile.labels.addressStreet").value ===
      "Praca da Se",
  );
  assert.deepEqual(panel.of("company"), [["company", "11222333000181"]]);
  assert.equal(
    panel.field("fiscal.profile.labels.legalName").value,
    "Nome que editei",
  );
  assert.equal(panel.field("fiscal.profile.labels.addressNumber").value, "10");
  assert.equal(
    panel.field("fiscal.profile.labels.addressPostalCode").value,
    "01001-000",
  );
  assert.equal(panel.of("profile").length, 0);
});

test("resposta de CNPJ antigo nao preenche a empresa nova", async (context) => {
  let resolveLookup;
  const pending = new Promise((resolve) => {
    resolveLookup = resolve;
  });
  const panel = await openPanel({ companyLookup: () => pending });
  context.after(() => panel.cleanup());
  await click(panel.q(".fsc-company-lookup button"));
  await input(panel.field("fiscal.profile.labels.cnpj"), "04252011000110");
  await act(async () =>
    resolveLookup({ cnpj: "11222333000181", addressStreet: "Endereco antigo" }),
  );
  await flush();
  assert.equal(panel.field("fiscal.profile.labels.addressStreet").value, "");
});
