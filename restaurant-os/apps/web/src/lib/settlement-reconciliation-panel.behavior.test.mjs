import assert from "node:assert/strict";
import { createHash } from "node:crypto";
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
 * O PAINEL DA CONCILIACAO D+1 — montado (auditoria de testes, item 12, fase
 * 2, continuacao).
 *
 * `settlement-reconciliation-panel-contract.test.mjs` lia o painel, o
 * `api.ts`, o controller, o parser e os catalogos como texto. O SERVIDOR ja
 * era executado: `payment-settlement.controller.spec` (settings.manage +
 * StepUpGuard + recibo http + 5/min para importar; settings.view para ler),
 * `route-authority-inventory.spec` (as quatro rotas), o
 * `mercadopago-released-money.parser.spec` (lista fechada de quinze colunas,
 * largura diferente e erro, teto de 64, so NOMES das ignoradas) e o
 * `payment-settlement.service.spec` (linha recusada com o numero; arquivo em
 * voo com 409 proprio). Aqui:
 *
 *   - o `api.ts` real fala as mesmas quatro rotas que o inventario do
 *     servidor fixa;
 *   - o painel real le o arquivo no navegador sem normalizar e manda o
 *     SHA-256 do texto exato; o nome so vai quando cabe no formato do DTO;
 *   - o botao nao sai sem arquivo, sem motivo de 8 ou sem segundo fator, e
 *     quem so le nao ve o bloco de envio;
 *   - o recibo fica no proprio bloco, com o saldo conferido, duplicata,
 *     recasamento e colunas ignoradas;
 *   - a tabela por dia mostra dinheiro pelo formatador da filial, com o
 *     alerta nas colunas que nao fecharam;
 *   - a recusa de linha diz o NUMERO e nunca a celula do servidor;
 *   - tudo resolve nos dois idiomas so com a parte `settings` carregada.
 */
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const i18next = require("i18next");

// O navegador tem `FileReader`; o Node nao. O do jsdom le o `File` do jsdom.
Object.defineProperty(globalThis, "FileReader", {
  configurable: true,
  value: window.FileReader,
});
globalThis.CSS ??= { escape: (value) => String(value).replace(/[:]/g, "\\:") };

const keyT = (key, values) =>
  values && typeof values === "object"
    ? `${key} ${Object.entries(values)
        .map(([name, value]) => `${name}=${value}`)
        .join(" ")}`
    : key;

const http = loadComponent("lib/http-contract.ts");
const errors = loadComponent("lib/api-error.ts", {
  "./http-contract.ts": http,
});
const operator = loadComponent("lib/operator-error.ts", {
  "./api-error.ts": errors,
});
const realFormatters = loadComponent("ui/formatters.ts", {
  "../i18n": { __esModule: true, default: { t: (key) => key } },
});
const formatters = {
  ...realFormatters,
  currentBranchDateKey: () => "2026-10-11",
  formatCurrency: (cents) => `¤${cents}`,
  formatDate: (value) => `D(${value})`,
  formatDateTime: (value) => `DT(${value instanceof Date ? "now" : value})`,
};

const DAY = {
  day: "2026-10-09",
  creditsCents: 12345,
  debitsCents: 2000,
  feesCents: 399,
  chargebackDebitsCents: 1000,
  withdrawalDebitsCents: 500,
  chargebackCreditsCents: 200,
  withdrawalCreditsCents: 100,
  matched: 3,
  refundMatched: 2,
  unmatchedNoCharge: 1,
  chargesWithoutRelease: 0,
  amountMismatch: 0,
  refundMismatch: 1,
  refundWithoutIntent: 1,
  ignored: 0,
};
const RECEIPT = {
  importedAt: "2026-10-11T10:00:00Z",
  duplicate: false,
  rematch: null,
  ledgerRowCount: 12,
  byStatus: { MATCHED: 3, REFUND_MATCHED: 3 },
  balanceConsistent: true,
  openingBalanceCents: 32,
  closingBalanceCents: 32,
  ignoredColumns: [],
};

async function panel({
  canManage = true,
  mfaEnabled = true,
  days = { imports: 1, days: [DAY] },
  receipt = RECEIPT,
  importer,
  translate = keyT,
} = {}) {
  const calls = [];
  const api = {
    mfaStatus: async () => ({ enabled: mfaEnabled }),
    paymentSettlements: {
      days: async (_token, query) => {
        calls.push(["days", query]);
        return days;
      },
      importMercadoPago: async (_token, body) => {
        calls.push(["import", body]);
        return importer ? importer(body) : receipt;
      },
    },
  };
  const { SettlementReconciliationPanel } = loadComponent(
    "components/settings/SettlementReconciliationPanel.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t: translate }) },
      "../../lib/api": { api },
      "../../lib/operator-error": operator,
      "../../ui/formatters": formatters,
    },
  );
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const view = await mount(
    SettlementReconciliationPanel,
    { token: "fixture", canManage },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
  const q = (selector) => view.element.querySelector(selector);
  const fields = () => [...view.element.querySelectorAll(".srp__upload input")];
  return {
    ...view,
    calls,
    client,
    q,
    submit: () => q(".srp__upload .srp__btn--primary"),
    fileInput: () => fields().find((node) => node.type === "file"),
    reasonInput: () => fields().find((node) => node.type === "text"),
    imports: () =>
      calls.filter(([name]) => name === "import").map(([, body]) => body),
    async choose(name, text) {
      const file = new window.File([text], name, { type: "text/csv" });
      const target = this.fileInput();
      Object.defineProperty(target, "files", {
        configurable: true,
        value: [file],
      });
      await act(async () => {
        target.dispatchEvent(new window.Event("change", { bubbles: true }));
      });
      await waitFor(() => q(".srp__facts"), "o arquivo nao foi lido");
    },
    async ready() {
      await waitFor(
        () => q(".srp__table") || q(".srp__empty") || q(".srp__failure"),
      );
    },
    async cleanup() {
      await view.unmount();
      client.clear();
    },
  };
}

async function translator(locale) {
  const i18n = i18next.createInstance();
  await i18n.init({
    lng: locale,
    resources: {
      [locale]: {
        translation: await loadCatalogWithParts(locale, ["settings"]),
      },
    },
    interpolation: { escapeValue: false },
  });
  return i18n.t.bind(i18n);
}

const CSV =
  "DATE;SOURCE_ID;DESCRIPTION\r\n2026-10-09T10:00:00.000-03:00;123;payment\r\n";

test("resumo da conciliacao conta dias divergentes sem confundir dias com quantidade de erros", async () => {
  const view = await panel({
    days: {
      imports: 2,
      days: [
        DAY,
        {
          ...DAY,
          day: "2026-10-10",
          unmatchedNoCharge: 0,
          refundMismatch: 0,
          refundWithoutIntent: 0,
        },
      ],
    },
  });
  try {
    await waitFor(() => view.element.querySelector(".pws-facts"));
    assert.deepEqual(
      [...view.element.querySelectorAll(".pws-facts dd")].map(
        (node) => node.textContent,
      ),
      ["2", "2", "1"],
    );
    assert.equal(
      view.element.querySelector('[aria-current="step"]').textContent,
      "3settings.personalWorkspace.receiving.reconciliation",
    );
  } finally {
    await view.cleanup();
  }
});

/* ------------------------------- as quatro rotas ------------------------------- */

test("o api.ts real fala as quatro rotas que o inventario do servidor fixa", async (t) => {
  const { api } = loadComponent("lib/api.ts", {
    "./config": { config: { apiUrl: "http://fixture.invalid" } },
    "../i18n": { __esModule: true, default: { t: (key) => key } },
    "./cursor-page.js": {},
    "./auth-refresh-policy.js": {},
    "./http-contract": http,
    "./api-error.ts": errors,
  });
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  const sent = [];
  globalThis.fetch = async (url, init) => {
    const parsed = new URL(String(url));
    sent.push({
      method: init.method ?? "GET",
      path: parsed.pathname,
      query: Object.fromEntries(parsed.searchParams),
      body: init.body ? JSON.parse(init.body) : null,
    });
    return new Response("{}", {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  const body = {
    csvText: CSV,
    reason: "fechamento de outubro",
    expectedSha256: "a".repeat(64),
  };
  await api.paymentSettlements.importMercadoPago("token", body);
  await api.paymentSettlements.imports("token", { page: 2, limit: 10 });
  await api.paymentSettlements.import("token", "imp-1", { page: 1 });
  await api.paymentSettlements.days("token", {
    from: "2026-09-12",
    to: "2026-10-11",
  });
  assert.deepEqual(
    sent.map(({ method, path }) => `${method} ${path}`),
    [
      "POST /payments/settlements/mercadopago/imports",
      "GET /payments/settlements/mercadopago/imports",
      "GET /payments/settlements/mercadopago/imports/imp-1",
      "GET /payments/settlements/mercadopago/days",
    ],
  );
  assert.deepEqual(sent[0].body, body);
  assert.deepEqual(sent[1].query, { page: "2", limit: "10" });
  assert.deepEqual(sent[3].query, { from: "2026-09-12", to: "2026-10-11" });
});

/* ------------------------------ o arquivo e o hash ------------------------------ */

test("o arquivo e lido sem normalizar e o SHA-256 do texto exato viaja com o corpo", async () => {
  const view = await panel();
  try {
    await view.ready();
    await view.choose("liberacoes outubro.csv", CSV);
    const expected = createHash("sha256").update(CSV).digest("hex");
    assert.equal(view.q(".srp__hash").textContent, expected);
    await input(view.reasonInput(), "  fechamento de outubro  ");
    await click(view.submit());
    await waitFor(() => view.imports().length === 1);
    assert.deepEqual(view.imports()[0], {
      csvText: CSV,
      reason: "fechamento de outubro",
      fileName: "liberacoes outubro.csv",
      expectedSha256: expected,
    });
  } finally {
    await view.cleanup();
  }
});

test("nome fora do formato do DTO nao vai; o resto vai igual", async () => {
  const view = await panel();
  try {
    await view.ready();
    await view.choose("relatorio;final.txt", CSV);
    await input(view.reasonInput(), "fechamento de outubro");
    await click(view.submit());
    await waitFor(() => view.imports().length === 1);
    assert.equal("fileName" in view.imports()[0], false);
    assert.equal(view.imports()[0].csvText, CSV);
  } finally {
    await view.cleanup();
  }
});

/* ------------------------------ quem pode importar ------------------------------ */

test("sem arquivo, com motivo curto ou sem segundo fator o botao nao sai", async () => {
  const view = await panel();
  try {
    await view.ready();
    await input(view.reasonInput(), "fechamento de outubro");
    assert.equal(view.submit().disabled, true, "sem arquivo");
    await view.choose("a.csv", CSV);
    assert.equal(view.submit().disabled, false);
    await input(view.reasonInput(), " 1234567 ");
    assert.equal(
      view.submit().disabled,
      true,
      "sete caracteres uteis nao bastam",
    );
    assert.match(
      view.q(".srp__upload .srp__hint[role=status]").textContent,
      /reasonTooShort min=8/,
    );
    await input(view.reasonInput(), "12345678");
    assert.equal(view.submit().disabled, false, "oito bastam");
  } finally {
    await view.cleanup();
  }

  const noMfa = await panel({ mfaEnabled: false });
  try {
    await noMfa.ready();
    await noMfa.choose("a.csv", CSV);
    await input(noMfa.reasonInput(), "fechamento de outubro");
    await waitFor(() => noMfa.q(".srp__upload [role=status]"));
    assert.equal(noMfa.submit().disabled, true, "sem segundo fator");
    const hint = noMfa.q(
      `#${CSS.escape(noMfa.submit().getAttribute("aria-describedby"))}`,
    );
    assert.equal(hint.textContent, "settings.settlement.upload.mfaRequired");
  } finally {
    await noMfa.cleanup();
  }
});

test("quem so le ve a tabela, nao o bloco de envio", async () => {
  const view = await panel({ canManage: false });
  try {
    await view.ready();
    assert.ok(view.q(".srp__upload") == null);
    assert.ok(view.q(".srp__table"));
  } finally {
    await view.cleanup();
  }
});

/* ---------------------------------- o recibo ---------------------------------- */

async function receiptOf(receipt) {
  const view = await panel({ receipt });
  try {
    await view.ready();
    await view.choose("a.csv", CSV);
    await input(view.reasonInput(), "fechamento de outubro");
    await click(view.submit());
    await waitFor(() => view.q(".srp__done"));
    const done = view.q(".srp__done");
    return {
      warn: done.classList.contains("srp__done--warn"),
      role: done.getAttribute("role"),
      text: [...done.querySelectorAll("p")].map((node) => node.textContent),
    };
  } finally {
    await view.cleanup();
  }
}

test("o recibo fica no bloco: saldo conferido, quebrado, duplicata, recasamento e colunas ignoradas", async () => {
  const ok = await receiptOf(RECEIPT);
  assert.equal(ok.warn, false);
  assert.equal(ok.role, "status");
  assert.deepEqual(ok.text, [
    "settings.settlement.upload.done rows=12 matched=6",
    "settings.settlement.days.balanceOk opening=¤32 closing=¤32",
  ]);

  const broken = await receiptOf({
    ...RECEIPT,
    balanceConsistent: false,
    ignoredColumns: ["PAYER_NAME", "EXTRA"],
  });
  assert.equal(broken.warn, true);
  assert.deepEqual(broken.text.slice(1), [
    "settings.settlement.days.balanceBroken",
    "settings.settlement.upload.ignoredColumns columns=PAYER_NAME, EXTRA",
  ]);

  const duplicate = await receiptOf({ ...RECEIPT, duplicate: true });
  assert.match(
    duplicate.text[0],
    /^settings\.settlement\.upload\.duplicate importedAt=DT\(2026-10-11T10:00:00Z\)$/,
  );
  const rematched = await receiptOf({
    ...RECEIPT,
    duplicate: true,
    rematch: { status: "UPDATED", changedRows: 4 },
  });
  assert.match(
    rematched.text[0],
    /^settings\.settlement\.upload\.rematched .*count=4/,
  );
  const skipped = await receiptOf({
    ...RECEIPT,
    duplicate: true,
    rematch: { status: "SKIPPED_FILE_NOT_ACCEPTED" },
  });
  assert.match(
    skipped.text[0],
    /^settings\.settlement\.upload\.rematchSkipped /,
  );
});

/* ------------------------------- a tabela por dia ------------------------------- */

test("a tabela por dia: dez colunas, dinheiro e data pelo formatador da filial, alerta no que nao fechou", async () => {
  const view = await panel();
  try {
    await view.ready();
    const heads = [
      ...view.element.querySelectorAll(".srp__table thead th"),
    ].map((node) =>
      node.textContent.replace("settings.settlement.days.columns.", ""),
    );
    assert.deepEqual(heads, [
      "day",
      "credits",
      "debits",
      "fees",
      "chargebacksAndWithdrawals",
      "matched",
      "unmatchedNoCharge",
      "chargesWithoutRelease",
      "amountMismatch",
      "refundMismatch",
    ]);
    const row = view.q(".srp__table tbody tr");
    const cells = [...row.children].map((node) => node.textContent);
    assert.deepEqual(cells, [
      "D(2026-10-09T12:00:00)",
      "¤12345",
      "¤2000",
      "¤399",
      "¤1200",
      "5",
      "1",
      "0",
      "0",
      "2",
    ]);
    const danger = [...row.children].map((node) =>
      node.classList.contains("srp__cell--danger"),
    );
    assert.deepEqual(danger, [
      false,
      false,
      false,
      false,
      false,
      false,
      true,
      false,
      false,
      true,
    ]);
    assert.ok(row.classList.contains("srp__row--danger"));
    assert.deepEqual(view.calls[0], [
      "days",
      { from: "2026-09-12", to: "2026-10-11" },
    ]);
    const query = view.client.getQueryCache().find({
      queryKey: ["payment-settlements", "days", "2026-09-12", "2026-10-11"],
    });
    assert.ok(query, "a chave da consulta carrega a janela");
    assert.equal(query.options.refetchInterval, 150_000);
  } finally {
    await view.cleanup();
  }
});

test("importar invalida a tabela por dia", async () => {
  const view = await panel();
  try {
    await view.ready();
    await view.choose("a.csv", CSV);
    await input(view.reasonInput(), "fechamento de outubro");
    await click(view.submit());
    await waitFor(() => view.q(".srp__done"));
    await waitFor(
      () => view.calls.filter(([name]) => name === "days").length === 2,
    );
  } finally {
    await view.cleanup();
  }
});

/* ---------------------------------- as recusas ---------------------------------- */

test("a recusa de linha diz o NUMERO e nunca a celula; o arquivo em voo tem frase propria", async () => {
  const refuse =
    (payload, status = 400) =>
    async () => {
      throw new errors.ApiError("Bad Request", status, payload);
    };
  const failure = async (importer) => {
    const view = await panel({ importer });
    try {
      await view.ready();
      await view.choose("a.csv", CSV);
      await input(view.reasonInput(), "fechamento de outubro");
      await click(view.submit());
      await waitFor(() => view.q(".srp__failure"));
      return view.q(".srp__failure").textContent;
    } finally {
      await view.cleanup();
    }
  };
  const line = await failure(
    refuse({
      code: "SETTLEMENT_CSV_INVALID",
      line: 7,
      message: "Linha 7: celula PAYER_DOC=12345678900 ilegivel",
    }),
  );
  assert.equal(line, "settings.settlement.errors.csvInvalidLine line=7");
  assert.equal(line.includes("12345678900"), false);
  assert.equal(
    await failure(refuse({ code: "SETTLEMENT_CSV_INVALID", line: "7" })),
    "settings.settlement.errors.csvInvalid",
    "linha que nao e inteiro nao vira numero",
  );
  assert.equal(
    await failure(refuse({ code: "SETTLEMENT_IMPORT_IN_PROGRESS" }, 409)),
    "settings.settlement.errors.importInProgress",
  );
});

/* ----------------------------------- idiomas ----------------------------------- */

for (const locale of ["pt-BR", "en-US"]) {
  test(`o painel resolve nos dois idiomas so com a parte settings, plural sem "(s)" (${locale})`, async () => {
    const t = await translator(locale);
    const raw = /settings\.settlement|common\.|\{\{|\(s\)/;
    const screens = [];
    for (const [receipt, extra] of [
      [RECEIPT, {}],
      [{ ...RECEIPT, balanceConsistent: false, ignoredColumns: ["X"] }, {}],
      [
        {
          ...RECEIPT,
          duplicate: true,
          rematch: { status: "UPDATED", changedRows: 1 },
        },
        {},
      ],
      [
        {
          ...RECEIPT,
          duplicate: true,
          rematch: { status: "UPDATED", changedRows: 3 },
        },
        {},
      ],
      [
        {
          ...RECEIPT,
          duplicate: true,
          rematch: { status: "SKIPPED_FILE_NOT_ACCEPTED" },
        },
        {},
      ],
      [{ ...RECEIPT, duplicate: true }, { days: { imports: 0, days: [] } }],
      [RECEIPT, { days: { imports: 2, days: [] }, mfaEnabled: false }],
    ]) {
      const view = await panel({ receipt, translate: t, ...extra });
      try {
        await view.ready();
        await view.choose("a.csv", CSV);
        await input(view.reasonInput(), "curto");
        screens.push(view.element.textContent);
        await input(view.reasonInput(), "fechamento de outubro");
        if (!view.submit().disabled) {
          await click(view.submit());
          await waitFor(() => view.q(".srp__done"));
        }
        screens.push(view.element.textContent);
      } finally {
        await view.cleanup();
      }
    }
    for (const screen of screens) assert.doesNotMatch(screen, raw);
    const one = t("settings.settlement.upload.rematched", {
      count: 1,
      importedAt: "x",
    });
    const three = t("settings.settlement.upload.rematched", {
      count: 3,
      importedAt: "x",
    });
    assert.notEqual(
      one,
      three.replace("3", "1"),
      "singular e plural sao frases diferentes",
    );
  });
}
