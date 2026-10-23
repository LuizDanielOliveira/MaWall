import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  act,
  click,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";
import { loadCatalogWithParts } from "./locale-catalog.mjs";

/*
 * O PAINEL FISCAL DO PRODUTO NO INSPETOR, montado (nota fiscal, passo F1, D7).
 *
 * O produto herda da categoria campo a campo e so guarda a excecao. Aqui se
 * prova, com o painel real e um servidor falso:
 *  - nasce recolhido e so le o servidor quando abre;
 *  - cada codigo diz de onde vem (proprio, "de Bebidas", falta);
 *  - editar mostra o herdado como dica no campo vazio, e salvar manda o
 *    conjunto inteiro (o vazio continua herdando), acendendo so o que mudou;
 *  - "Voltar a herdar tudo" apaga a excecao;
 *  - o inspetor so traz o painel para quem pode ver configuracoes, e so deixa
 *    gravar quem pode gerenciar.
 */
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const i18next = require("i18next");
const h = React.createElement;

const apiError = loadComponent("lib/api-error.ts");
const { FISCAL_CODE_FIELDS } = loadComponent("lib/fiscal-api.ts", {
  "./api": {},
});
const { FISCAL_TAX_FIELDS } = loadComponent("lib/fiscal-tax-fields.ts");
const keyT = (key, values) => {
  if (!values || typeof values !== "object") return key;
  const shown = Object.entries(values).filter(
    ([name]) => name !== "defaultValue",
  );
  return shown.length === 0
    ? key
    : `${key} ${shown.map(([name, value]) => `${name}=${value}`).join(" ")}`;
};

const CATEGORY_CODES = {
  ...Object.fromEntries(FISCAL_TAX_FIELDS.map((field) => [field, null])),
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

function detail(own) {
  const ownCodes = own
    ? {
        ...Object.fromEntries(FISCAL_CODE_FIELDS.map((f) => [f, null])),
        gtin: null,
        ...own,
        source: "MANUAL",
      }
    : null;
  const effective = {};
  const inherited = [];
  for (const field of FISCAL_CODE_FIELDS) {
    if (ownCodes && ownCodes[field] !== null)
      effective[field] = ownCodes[field];
    else if (CATEGORY_CODES[field] !== null) {
      effective[field] = CATEGORY_CODES[field];
      inherited.push(field);
    } else effective[field] = null;
  }
  effective.gtin = ownCodes?.gtin ?? null;
  return {
    taxRegime: 1,
    productId: "p1",
    name: "Cerveja",
    sku: "CER-1",
    isActive: true,
    categoryId: "c1",
    categoryName: "Bebidas",
    own: ownCodes,
    effective,
    inherited,
    missing: [],
    toConfirm: false,
    category: {
      categoryId: "c1",
      name: "Bebidas",
      isActive: true,
      codes: CATEGORY_CODES,
      source: "MANUAL",
      confirmedAt: "2026-10-16T12:00:00.000Z",
      toConfirm: false,
      updatedAt: "2026-10-16T12:00:00.000Z",
    },
  };
}

async function openProduct({
  canManage = true,
  t = keyT,
  own = { ncm: "22030000" },
  putFailures = [],
  readFailure = null,
  clearGate = null,
} = {}) {
  const calls = [];
  // Falhas que acontecem UMA vez, na ordem (o timeout antes da retentativa).
  const failures = [...putFailures];
  let current = detail(own);
  let keys = 0;
  const api = {
    FISCAL_CODE_FIELDS,
    fiscalGestureKey: (command) => `fiscal.${command}.gesture-${(keys += 1)}`,
    readProductFiscalCodes: async (_token, productId) => {
      calls.push(["read", productId]);
      if (readFailure) throw readFailure;
      return structuredClone(current);
    },
    putProductFiscalCodes: async (_token, productId, body, key) => {
      calls.push(["put", productId, structuredClone(body), key]);
      const failure = failures.shift();
      if (failure) throw failure;
      const filled = Object.fromEntries(
        Object.entries(body).filter(([, value]) => value !== null),
      );
      current = detail(filled);
      return { action: "UPDATE", ...structuredClone(current) };
    },
    clearProductFiscalCodes: async (_token, productId, key) => {
      calls.push(["clear", productId, key]);
      if (clearGate) await clearGate;
      current = detail(null);
      return { action: "CLEAR", ...structuredClone(current) };
    },
  };
  const { ProductFiscalPanel } = loadComponent(
    "components/settings/fiscal/ProductFiscalPanel.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t }) },
      "../../../lib/fiscal-api": api,
      "../../../lib/api-error": apiError,
    },
  );
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const view = await mount(
    ProductFiscalPanel,
    { token: "fixture", productId: "p1", canManage },
    (child) => h(QueryClientProvider, { client }, child),
  );
  const q = (selector) => view.element.querySelector(selector);
  const all = (selector) => [...view.element.querySelectorAll(selector)];
  return {
    ...view,
    calls,
    q,
    all,
    of: (name) => calls.filter(([kind]) => kind === name),
    field: (label) => {
      const target = all(".fsc-field__label").find(
        (node) => node.textContent === label,
      );
      assert.ok(target, `campo ${label} nao existe`);
      return document.getElementById(target.getAttribute("for"));
    },
    rows: () =>
      Object.fromEntries(
        all(".fsc-product__code").map((row) => [
          row.querySelector("dt").textContent,
          [
            row.querySelector(".fsc-cell__value").textContent,
            row.querySelector(".fsc-origin").textContent,
          ],
        ]),
      ),
    async openPanel() {
      await click(q(".fsc-product__toggle"));
      await waitFor(() => q(".fsc-product__codes"), "o painel nao abriu");
    },
    async cleanup() {
      await view.unmount();
      client.clear();
    },
  };
}

test("nasce recolhido e so le o servidor quando abre", async () => {
  const panel = await openProduct();
  const toggle = panel.q(".fsc-product__toggle");
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  assert.equal(panel.of("read").length, 0);
  await panel.openPanel();
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  assert.deepEqual(panel.of("read"), [["read", "p1"]]);
  assert.ok(toggle.textContent.includes("fiscal.product.summary.own"));
  await panel.cleanup();
});

test("cada codigo diz de onde vem: proprio, da categoria, ou vazio", async () => {
  const panel = await openProduct();
  await panel.openPanel();
  const rows = panel.rows();
  assert.deepEqual(rows["fiscal.fields.ncm"], [
    "22030000",
    "fiscal.product.origin.own",
  ]);
  assert.deepEqual(rows["fiscal.fields.cfop"], [
    "5102",
    "fiscal.product.origin.inherited category=Bebidas",
  ]);
  assert.deepEqual(rows["fiscal.fields.cest"], [
    "—",
    "fiscal.product.origin.empty",
  ]);
  assert.deepEqual(rows["fiscal.fields.gtin"], [
    "—",
    "fiscal.product.origin.empty",
  ]);
  await panel.cleanup();
});

test("editar: o vazio mostra o herdado e continua herdando; salvar manda o conjunto e acende o que mudou", async () => {
  const panel = await openProduct();
  await panel.openPanel();
  await click(
    panel
      .all(".fsc-product button")
      .find((node) => node.textContent === "fiscal.product.edit"),
  );
  const ncm = panel.field("fiscal.fields.ncm");
  const cfop = panel.field("fiscal.fields.cfop");
  assert.equal(ncm.value, "22030000", "a excecao propria vem preenchida");
  assert.equal(cfop.value, "", "o herdado nao vira excecao sozinho");
  assert.equal(
    cfop.placeholder,
    "fiscal.product.inheritPlaceholder value=5102",
  );
  await input(cfop, "5405");
  await click(panel.q(".fsc-product button[type=submit]"));
  await waitFor(() => panel.of("put").length === 1);
  const [[, productId, body, key]] = panel.of("put");
  assert.equal(productId, "p1");
  assert.deepEqual(body, {
    ...Object.fromEntries(FISCAL_TAX_FIELDS.map((field) => [field, null])),
    ncm: "22030000",
    cfop: "5405",
    csosn: null,
    cstIcms: null,
    cest: null,
    origin: null,
    unit: null,
    cClassTrib: null,
    cstIbsCbs: null,
    gtin: null,
  });
  assert.match(key, /^fiscal\.product\./);
  await waitFor(() => panel.q(".fsc-product__codes"));
  assert.deepEqual(
    panel
      .all(".fsc-product__code.is-confirmed dt")
      .map((node) => node.textContent),
    ["fiscal.fields.cfop"],
  );
  assert.deepEqual(panel.rows()["fiscal.fields.cfop"], [
    "5405",
    "fiscal.product.origin.own",
  ]);
  assert.equal(
    panel.q(".fsc-product .fsc-notice").textContent,
    "fiscal.product.saved",
  );
  await panel.cleanup();
});

test("Voltar a herdar tudo apaga a excecao e tudo passa a vir da categoria", async () => {
  const panel = await openProduct();
  await panel.openPanel();
  await click(
    panel
      .all(".fsc-product button")
      .find((node) => node.textContent === "fiscal.product.clear"),
  );
  await waitFor(() => panel.of("clear").length === 1);
  assert.match(panel.of("clear")[0][2], /^fiscal\.product-clear\./);
  await waitFor(
    () =>
      panel.q(".fsc-product .fsc-notice")?.textContent ===
      "fiscal.product.cleared",
  );
  assert.deepEqual(panel.rows()["fiscal.fields.ncm"], [
    "22021000",
    "fiscal.product.origin.inherited category=Bebidas",
  ]);
  // Sem excecao, nao ha o que apagar.
  assert.equal(
    panel
      .all(".fsc-product button")
      .some((node) => node.textContent === "fiscal.product.clear"),
    false,
  );
  await panel.cleanup();
});

test("parametros tributarios do produto sobrevivem à edição e um zero explícito não volta a herdar", async () => {
  const panel = await openProduct({
    own: {
      icmsRate: "18.0000",
      fcpRate: "0.0000",
      pisCofinsBaseMode: "NET_OF_ICMS_FCP",
    },
  });
  try {
    await panel.openPanel();
    await click(
      panel
        .all(".fsc-product button")
        .find((node) => node.textContent === "fiscal.product.edit"),
    );
    assert.equal(panel.field("fiscal.fields.icmsRate").value, "18.0000");
    assert.equal(panel.field("fiscal.fields.fcpRate").value, "0.0000");
    await input(panel.field("fiscal.fields.icmsRate"), "17,5000");
    await click(panel.q(".fsc-product button[type=submit]"));
    await waitFor(() => panel.of("put").length === 1);
    const body = panel.of("put")[0][2];
    assert.equal(body.icmsRate, "17.5000");
    assert.equal(body.fcpRate, "0.0000");
    assert.equal(body.pisCofinsBaseMode, "NET_OF_ICMS_FCP");
    assert.equal(body.cbsRate, null);
    await waitFor(() => panel.q(".fsc-product__codes"));
    await click(
      panel
        .all(".fsc-product button")
        .find((node) => node.textContent === "fiscal.product.edit"),
    );
    assert.equal(panel.field("fiscal.fields.icmsRate").value, "17.5000");
    await input(panel.field("fiscal.fields.icmsRate"), "");
    await click(panel.q(".fsc-product button[type=submit]"));
    await waitFor(() => panel.of("put").length === 2);
    assert.equal(panel.of("put")[1][2].icmsRate, null);
    assert.equal(panel.of("put")[1][2].fcpRate, "0.0000");
  } finally {
    await panel.cleanup();
  }
});

test("timeout ao salvar a excecao: a retentativa leva a mesma chave; herdar tudo e outro gesto", async () => {
  const timeout = new apiError.ApiError(
    "timeout",
    0,
    null,
    "timeout",
    "timeout",
  );
  const panel = await openProduct({ putFailures: [timeout] });
  await panel.openPanel();
  await click(
    panel
      .all(".fsc-product button")
      .find((node) => node.textContent === "fiscal.product.edit"),
  );
  await input(panel.field("fiscal.fields.cfop"), "5405");
  await click(panel.q(".fsc-product button[type=submit]"));
  await waitFor(
    () => panel.q(".fsc-product .fsc-notice")?.getAttribute("role") === "alert",
    "o timeout nao apareceu no painel",
  );
  await click(panel.q(".fsc-product button[type=submit]"));
  await waitFor(
    () =>
      panel.q(".fsc-product .fsc-notice")?.textContent ===
      "fiscal.product.saved",
  );
  const [first, retry] = panel.of("put");
  assert.deepEqual(retry[2], first[2], "o mesmo conjunto");
  assert.equal(retry[3], first[3], "a mesma chave");

  // "Voltar a herdar tudo" e outro comando: nunca reaproveita a chave do PUT.
  await click(
    panel
      .all(".fsc-product button")
      .find((node) => node.textContent === "fiscal.product.clear"),
  );
  await waitFor(() => panel.of("clear").length === 1);
  assert.match(panel.of("clear")[0][2], /^fiscal\.product-clear\./);
  assert.notEqual(panel.of("clear")[0][2], first[3]);
  await panel.cleanup();
});

test("a recusa marca o campo; corrigir o campo apaga a marca antes do proximo salvar", async () => {
  const refusal = new apiError.ApiError("x", 400, {
    code: "FISCAL_CODES_INVALID",
    fields: [{ field: "ncm", reason: "NCM_FORMAT" }],
  });
  const panel = await openProduct({ putFailures: [refusal] });
  await panel.openPanel();
  await click(
    panel
      .all(".fsc-product button")
      .find((node) => node.textContent === "fiscal.product.edit"),
  );
  const ncm = panel.field("fiscal.fields.ncm");
  await input(ncm, "2203");
  await click(panel.q(".fsc-product button[type=submit]"));
  await waitFor(
    () => ncm.getAttribute("aria-invalid") === "true",
    "a recusa nao marcou o NCM",
  );
  const hint = () =>
    document.getElementById(ncm.getAttribute("aria-describedby")).textContent;
  assert.equal(hint(), "fiscal.reasons.NCM_FORMAT");
  await input(ncm, "22030000");
  assert.equal(ncm.getAttribute("aria-invalid"), null);
  assert.equal(
    hint(),
    "fiscal.hints.ncm",
    "o motivo da recusa sai; volta a dica do campo",
  );
  await panel.cleanup();
});

test("quem so ve nao edita", async () => {
  const panel = await openProduct({ canManage: false });
  await panel.openPanel();
  assert.equal(
    panel
      .all(".fsc-product button")
      .filter((node) => node !== panel.q(".fsc-product__toggle")).length,
    0,
  );
  await panel.cleanup();
});

test("com 'Voltar a herdar tudo' no ar, Editar espera; a resposta nao fecha uma edicao recem-aberta", async () => {
  let release;
  const clearGate = new Promise((resolve) => {
    release = resolve;
  });
  const panel = await openProduct({ clearGate });
  await panel.openPanel();
  const button = (label) =>
    panel.all(".fsc-product button").find((node) => node.textContent === label);
  await click(button("fiscal.product.clear"));
  await waitFor(() => panel.of("clear").length === 1);
  assert.equal(
    button("fiscal.product.edit").disabled,
    true,
    "Editar espera a resposta",
  );
  // O clique no Editar travado nao abre o formulario com a excecao velha.
  await click(button("fiscal.product.edit"));
  assert.equal(panel.q(".fsc-product form"), null);

  await act(async () => {
    release();
    await clearGate;
  });
  await waitFor(
    () =>
      panel.q(".fsc-product .fsc-notice")?.textContent ===
      "fiscal.product.cleared",
  );
  assert.equal(button("fiscal.product.edit").disabled, false);
  await click(button("fiscal.product.edit"));
  // Aberta depois da resposta, a edicao parte do que o servidor tem agora:
  // nenhuma excecao propria.
  assert.equal(panel.field("fiscal.fields.ncm").value, "");
  await panel.cleanup();
});

test("leitura recusada por falta de filial: o painel diz o que fazer, nao so 'tente de novo'", async () => {
  const refusal = new apiError.ApiError("x", 400, {
    code: "ACTIVE_BRANCH_REQUIRED",
    message: "Selecione uma filial.",
  });
  const t = (key, values) =>
    key === "fiscal.errors.ACTIVE_BRANCH_REQUIRED"
      ? "Escolha uma filial (copy)"
      : keyT(key, values);
  const panel = await openProduct({ readFailure: refusal, t });
  await click(panel.q(".fsc-product__toggle"));
  await waitFor(() => panel.q(".fsc-product__state"), "a falha nao apareceu");
  assert.equal(
    panel.q(".fsc-product__state p").textContent,
    "Escolha uma filial (copy)",
  );
  await panel.cleanup();
});

for (const locale of ["pt-BR", "en-US"]) {
  test(`${locale}: o painel do produto nao mostra chave crua`, async () => {
    const i18n = i18next.createInstance();
    await i18n.init({
      lng: locale,
      resources: {
        [locale]: {
          translation: await loadCatalogWithParts(locale, ["fiscal"]),
        },
      },
      interpolation: { escapeValue: false },
    });
    const panel = await openProduct({ t: i18n.t.bind(i18n) });
    await panel.openPanel();
    await click(panel.all(".fsc-product .fsc-editor__actions button")[0]);
    assert.equal(
      /\bfiscal\.[a-z]+\.[A-Za-z]/.test(panel.element.textContent),
      false,
    );
    assert.equal(
      panel
        .all("input[placeholder]")
        .some((node) => node.placeholder.startsWith("fiscal.")),
      false,
    );
    await panel.cleanup();
  });
}

/* ------------------- o inspetor so traz o painel a quem pode ------------------- */

async function inspector(permissions) {
  const AuthContext = React.createContext(null);
  const seen = [];
  const { ProductInspector } = loadComponent(
    "components/menu/ProductInspector.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t: keyT }) },
      "../../auth/use-auth": { AuthContext, useAuth: () => React.useContext(AuthContext) },
      "../settings/fiscal/product-fiscal-entry": {
        loadProductFiscalPanel: async () => ({ default: (props) => {
          seen.push(props);
          return h("div", { "data-fiscal-panel": props.productId });
        } }),
      },
      "../../ui/formatters": { formatCurrency: String, formatDateTime: String },
      "./ProductRecipePanel": { ProductRecipePanel: () => null },
      "../modifiers/ProductModifierGroupsPanel": {
        ProductModifierGroupsPanel: () => null,
      },
      "./use-menu-panel-dialog": { useMenuPanelDialog: () => ({}) },
    },
  );
  const user = {
    id: "u1",
    tenantId: "t1",
    branchId: "b1",
    roles: [],
    permissions,
  };
  const view = await mount(
    ProductInspector,
    {
      token: "fixture",
      product: {
        id: "p1",
        tenantId: "t1",
        branchId: "b1",
        name: "Cerveja",
        sku: null,
        priceCents: 1200,
        category: { name: "Bebidas" },
        modifierGroups: [],
        isActive: true,
        isAvailable: true,
        updatedAt: "2026-10-16T12:00:00Z",
      },
      state: {
        state: "SELLING",
        issues: [],
        checksPassed: 6,
        marginPercent: 50,
        explanation: { key: "x" },
      },
      station: null,
      canManage: true,
      canViewInventory: false,
      canManageInventory: false,
      busy: false,
      onEdit() {},
      onToggleAvailability() {},
      onToggleActive() {},
      onDuplicate() {},
      onClose() {},
    },
    (child) => h(AuthContext.Provider, { value: { user } }, child),
  );
  const fiscalTab = [...view.element.querySelectorAll('[role="tab"]')].find(tab => tab.textContent === "menu.editor.tabs.fiscal");
  assert.equal(Boolean(fiscalTab), permissions.includes("settings.view"));
  assert.equal(view.element.querySelector("[data-fiscal-panel]"), null, "fiscal data loads only when its tab is opened");
  if (fiscalTab) {
    await click(fiscalTab);
    await waitFor(() => Boolean(view.element.querySelector("[data-fiscal-panel]")));
  }
  return { view, seen };
}

test("o inspetor traz o painel fiscal so com settings.view, e grava so com settings.manage", async () => {
  const none = await inspector(["product.view", "product.manage"]);
  assert.equal(none.view.element.querySelector("[data-fiscal-panel]"), null);
  await none.view.unmount();

  const viewer = await inspector(["product.view", "settings.view"]);
  assert.ok(viewer.view.element.querySelector('[data-fiscal-panel="p1"]'));
  assert.equal(viewer.seen.at(-1).canManage, false);
  await viewer.view.unmount();

  const manager = await inspector(["settings.view", "settings.manage"]);
  assert.equal(manager.seen.at(-1).canManage, true);
  await manager.view.unmount();
});
